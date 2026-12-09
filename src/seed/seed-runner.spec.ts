import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildSeedPlan,
  DEFAULT_SEED_ORIGIN,
  type PlannedTruck,
} from './seed-data.js';
import {
  parseSeedCommand,
  parseSeedEnv,
  runSeedCommand,
  SeedConfigError,
  SeedRunner,
} from './seed-runner.js';

interface Op {
  method: string;
  args: unknown[];
}

/** `from(table)` 부터 await 까지 한 번의 쿼리 */
interface Query {
  table: string;
  ops: Op[];
}

type Result = {
  data: unknown;
  error: { message: string; code?: string } | null;
};
type Responder = (query: Query) => Result;

const CHAIN_METHODS = [
  'select',
  'insert',
  'upsert',
  'delete',
  'eq',
  'in',
  'like',
];

/** supabase-js 쿼리 빌더를 흉내 낸다. 쿼리마다 호출을 기록하고, await 하면 responder 결과를 돌려준다. */
function fakeClient(responder: Responder) {
  const queries: Query[] = [];
  const client = {
    from(table: string) {
      const query: Query = { table, ops: [] };
      queries.push(query);
      // 체인 메서드는 같은 틱에 모두 불리므로, 다음 마이크로태스크에서 기록이 끝난 쿼리로 결과를 정한다.
      const builder = new Promise<Result>((resolve) => {
        queueMicrotask(() => resolve(responder(query)));
      }) as Promise<Result> & Record<string, unknown>;
      for (const method of CHAIN_METHODS) {
        builder[method] = (...args: unknown[]) => {
          query.ops.push({ method, args });
          return builder;
        };
      }
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

function op(query: Query, method: string): Op | undefined {
  return query.ops.find((item) => item.method === method);
}

function kind(query: Query): string {
  return query.ops[0]?.method ?? '';
}

/** 정상 DB 흉내: upsert·insert 한 행에 id 를 붙여 돌려준다. 기존 트럭 조회는 `existingTrucks`. */
function happyResponder(existingTrucks: unknown[] = []): Responder {
  let nextId = 1000;
  return (query) => {
    const method = kind(query);
    if (method === 'select') return { data: existingTrucks, error: null };
    if (method === 'upsert' || method === 'insert') {
      const rows = query.ops[0].args[0] as Record<string, unknown>[];
      return {
        data: rows.map((row) => ({ id: (nextId += 1), ...row })),
        error: null,
      };
    }
    if (method === 'delete')
      return { data: [{ id: 1 }, { id: 2 }], error: null };
    return { data: null, error: null };
  };
}

function seedPlan(days = 2): PlannedTruck[] {
  return buildSeedPlan({
    origin: DEFAULT_SEED_ORIGIN,
    today: '2026-12-09',
    days,
  });
}

const BASE_ENV = {
  SUPABASE_URL: 'http://localhost:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'super-secret-service-role-key',
  SEED_TARGET_HOST: 'localhost:54321',
};

describe('SeedRunner.seed', () => {
  it('users 는 (provider, provider_id), food_trucks 는 share_slug 로 upsert 한다', async () => {
    const { client, queries } = fakeClient(happyResponder());
    await new SeedRunner(client).seed(seedPlan());

    const users = queries.find((q) => q.table === 'users');
    expect(kind(users!)).toBe('upsert');
    expect(op(users!, 'upsert')?.args[1]).toEqual({
      onConflict: 'provider,provider_id',
    });
    const userRows = op(users!, 'upsert')?.args[0] as Record<string, unknown>[];
    expect(userRows).toHaveLength(9);
    expect(userRows[0]).toEqual({
      provider: 'kakao',
      provider_id: 'seed:owner-takoyaki',
      nickname: '타코야끼 달인 사장님',
    });

    const truckUpsert = queries.find(
      (q) => q.table === 'food_trucks' && kind(q) === 'upsert',
    );
    expect(op(truckUpsert!, 'upsert')?.args[1]).toEqual({
      onConflict: 'share_slug',
    });
    const truckRows = op(truckUpsert!, 'upsert')?.args[0] as Record<
      string,
      unknown
    >[];
    expect(truckRows.map((row) => row.share_slug)).toEqual(
      seedPlan().map(({ key }) => `seed-${key}`),
    );
    // 소개글도 함께 upsert 한다(시드 데이터 그대로, newbie 는 null).
    expect(truckRows.map((row) => row.description)).toEqual(
      seedPlan().map(({ truck }) => truck.description),
    );
    expect(truckRows[0]).toMatchObject({
      name: '타코야끼 달인',
      description: expect.any(String),
    });
    expect(truckRows.at(-1)).toMatchObject({ description: null });
    // 소유자는 방금 upsert 한 시드 사용자 id
    const userIds = new Set(userRows.map((_, index) => 1001 + index));
    for (const row of truckRows) {
      expect(userIds.has(row.owner_id as number)).toBe(true);
    }
  });

  it('모든 삭제는 이번 실행의 시드 트럭 id 로만 범위를 좁힌다(users·food_trucks 는 지우지 않음)', async () => {
    const { client, queries } = fakeClient(happyResponder());
    await new SeedRunner(client).seed(seedPlan());

    const truckUpsert = queries.find(
      (q) => q.table === 'food_trucks' && kind(q) === 'upsert',
    );
    const truckRows = op(truckUpsert!, 'upsert')?.args[0] as unknown[];
    // happyResponder 는 users 9행(1001~1009) 다음에 트럭 9행(1010~1018)에 id 를 붙인다.
    const seedTruckIds = truckRows.map((_, index) => 1010 + index);

    const deletes = queries.filter((q) => kind(q) === 'delete');
    expect(deletes.map((q) => q.table)).toEqual([
      'store_sessions',
      'locations',
      'menus',
    ]);
    for (const query of deletes) {
      // delete 뒤 조건은 in(food_truck_id, 시드 트럭 id) 하나뿐
      expect(query.ops.slice(1)).toEqual([
        { method: 'in', args: ['food_truck_id', seedTruckIds] },
      ]);
    }
  });

  it('메뉴·장소·세션·스냅샷을 실제 컬럼 이름으로 넣는다', async () => {
    const { client, queries } = fakeClient(happyResponder());
    const summary = await new SeedRunner(client).seed(seedPlan(2));

    const insertOf = (table: string) =>
      op(
        queries.find((q) => q.table === table && kind(q) === 'insert')!,
        'insert',
      )?.args[0] as Record<string, unknown>[];

    const menus = insertOf('menus');
    expect(menus).toHaveLength(21);
    expect(menus.find((row) => row.name === '치즈 타코야끼')).toMatchObject({
      price: 6000,
      sold_out_date: '2026-12-09',
      is_active: true,
    });
    expect(menus.find((row) => row.name === '카페라테')).toMatchObject({
      sold_out_date: '2026-12-08',
    });
    expect(menus.find((row) => row.name === '어묵')).toMatchObject({
      is_active: false,
      sold_out_date: null,
    });

    const locations = insertOf('locations');
    expect(locations).toHaveLength(9);
    expect(Object.keys(locations[0]).sort()).toEqual(
      ['address', 'food_truck_id', 'latitude', 'longitude', 'name'].sort(),
    );

    const sessions = insertOf('store_sessions');
    // 오늘·내일 × 8대 + 어제 2대
    expect(sessions).toHaveLength(18);
    expect(Object.keys(sessions[0]).sort()).toEqual(
      [
        'close_time',
        'closed_at',
        'food_truck_id',
        'latitude',
        'location_id',
        'location_label',
        'longitude',
        'open_time',
        'opened_at',
        'session_date',
        'status',
      ].sort(),
    );
    for (const session of sessions) {
      expect(session.location_id).toEqual(expect.any(Number));
    }

    const snapshots = insertOf('session_menus');
    expect(Object.keys(snapshots[0]).sort()).toEqual(
      ['menu_id', 'name', 'price', 'session_id'].sort(),
    );
    for (const snapshot of snapshots) {
      expect(snapshot.session_id).toEqual(expect.any(Number));
      expect(snapshot.menu_id).toEqual(expect.any(Number));
    }
    expect(snapshots.some((row) => row.name === '어묵')).toBe(false);
    expect(summary).toEqual({
      users: 9,
      foodTrucks: 9,
      menus: 21,
      locations: 9,
      sessions: 18,
      sessionMenus: snapshots.length,
    });
  });

  it('같은 슬러그의 트럭이 시드 사용자 소유가 아니면 upsert·삭제 없이 멈춘다', async () => {
    const { client, queries } = fakeClient(
      happyResponder([{ id: 7, owner_id: 42, share_slug: 'seed-takoyaki' }]),
    );
    await expect(new SeedRunner(client).seed(seedPlan())).rejects.toThrow(
      '소유자가 시드 사용자가 아닙니다',
    );
    expect(
      queries.some((q) => q.table === 'food_trucks' && kind(q) === 'upsert'),
    ).toBe(false);
    expect(queries.some((q) => kind(q) === 'delete')).toBe(false);
  });

  it('DB 오류면 그 단계에서 멈추고 메시지에 단계·코드를 넣는다', async () => {
    const { client, queries } = fakeClient((query) =>
      query.table === 'users'
        ? { data: null, error: { message: 'boom', code: '42P01' } }
        : happyResponder()(query),
    );
    await expect(new SeedRunner(client).seed(seedPlan())).rejects.toThrow(
      'users upsert 실패 (42P01): boom',
    );
    expect(queries).toHaveLength(1);
  });
});

describe('SeedRunner.clear', () => {
  it("provider_id like 'seed:%' 사용자만 지우고 지운 수를 돌려준다", async () => {
    const { client, queries } = fakeClient(happyResponder());
    await expect(new SeedRunner(client).clear()).resolves.toBe(2);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toEqual({
      table: 'users',
      ops: [
        { method: 'delete', args: [] },
        { method: 'like', args: ['provider_id', 'seed:%'] },
        { method: 'select', args: ['id'] },
      ],
    });
  });
});

describe('parseSeedEnv', () => {
  it('기본값: 서울시청, 7일', () => {
    expect(parseSeedEnv({ ...BASE_ENV })).toEqual({
      supabaseUrl: 'http://localhost:54321',
      targetHost: 'localhost:54321',
      serviceRoleKey: 'super-secret-service-role-key',
      origin: { latitude: 37.5666, longitude: 126.9784 },
      days: 7,
    });
  });

  describe('SEED_TARGET_HOST', () => {
    const PROJECT_ENV = {
      SUPABASE_URL: 'https://AbcDef.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'super-secret-service-role-key',
    };

    function messageOf(env: NodeJS.ProcessEnv): string {
      try {
        parseSeedEnv(env);
      } catch (error) {
        expect(error).toBeInstanceOf(SeedConfigError);
        return (error as Error).message;
      }
      throw new Error('오류가 나지 않음');
    }

    it.each([[undefined], [''], ['  ']])(
      '%o 이면 설정되지 않았다는 오류',
      (value) => {
        const message = messageOf({ ...PROJECT_ENV, SEED_TARGET_HOST: value });
        expect(message).toContain('SEED_TARGET_HOST 가 설정되지 않았습니다');
        expect(message).toContain('SUPABASE_URL 의 호스트를 그대로 적으세요');
        expect(message).not.toContain('supabase.co');
        expect(message).not.toContain('super-secret');
      },
    );

    it.each([
      ['다른 프로젝트', 'other.supabase.co'],
      ['스킴 포함', 'https://abcdef.supabase.co'],
      ['일부만', 'abcdef'],
      ['포트 차이', 'abcdef.supabase.co:443'],
    ])('%s(%s) 면 다르다는 오류, 호스트 값은 메시지에 없다', (_, value) => {
      const message = messageOf({ ...PROJECT_ENV, SEED_TARGET_HOST: value });
      expect(message).toContain(
        'SEED_TARGET_HOST 가 SUPABASE_URL 의 호스트와 다릅니다',
      );
      expect(message).not.toContain('abcdef');
      expect(message).not.toContain('super-secret');
    });

    it('URL 에 포트가 있으면 포트까지 같아야 한다', () => {
      expect(
        messageOf({ ...BASE_ENV, SEED_TARGET_HOST: 'localhost' }),
      ).toContain('다릅니다');
    });

    it.each([
      ['abcdef.supabase.co'],
      ['ABCDEF.SUPABASE.CO'],
      [' AbcDef.supabase.co '],
    ])('대소문자·앞뒤 공백 차이는 같은 호스트로 본다(%s)', (value) => {
      expect(
        parseSeedEnv({ ...PROJECT_ENV, SEED_TARGET_HOST: value }).targetHost,
      ).toBe('abcdef.supabase.co');
    });

    it('SUPABASE_URL·키 검사 뒤, SEED_* 검사 전에 확인한다', () => {
      expect(
        messageOf({ SEED_TARGET_HOST: 'x', SUPABASE_SERVICE_ROLE_KEY: 'k' }),
      ).toContain('SUPABASE_URL');
      expect(
        messageOf({
          SUPABASE_URL: 'https://a.supabase.co',
          SEED_TARGET_HOST: 'b',
        }),
      ).toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(
        messageOf({ ...PROJECT_ENV, SEED_TARGET_HOST: 'b', SEED_DAYS: '0' }),
      ).toContain('SEED_TARGET_HOST');
    });
  });

  it('기준점 범위 끝값(위도 ±85, 경도 ±175)은 받는다', () => {
    expect(
      parseSeedEnv({ ...BASE_ENV, SEED_LAT: '-85', SEED_LNG: '175' }).origin,
    ).toEqual({ latitude: -85, longitude: 175 });
    expect(
      parseSeedEnv({ ...BASE_ENV, SEED_LAT: '85.0', SEED_LNG: '-175.0' })
        .origin,
    ).toEqual({ latitude: 85, longitude: -175 });
  });

  it('SEED_LAT·SEED_LNG·SEED_DAYS 를 읽는다(빈 값은 기본값)', () => {
    expect(
      parseSeedEnv({
        ...BASE_ENV,
        SEED_LAT: '35.1796',
        SEED_LNG: '-129.5',
        SEED_DAYS: '60',
      }),
    ).toMatchObject({
      origin: { latitude: 35.1796, longitude: -129.5 },
      days: 60,
    });
    expect(
      parseSeedEnv({ ...BASE_ENV, SEED_LAT: '', SEED_DAYS: ' ' }),
    ).toMatchObject({
      origin: { latitude: 37.5666 },
      days: 7,
    });
  });

  it.each([
    ['SUPABASE_URL 없음', { SUPABASE_URL: undefined }, 'SUPABASE_URL'],
    ['SUPABASE_URL 형식', { SUPABASE_URL: 'not a url' }, 'SUPABASE_URL'],
    ['SUPABASE_URL ftp', { SUPABASE_URL: 'ftp://x' }, 'SUPABASE_URL'],
    ['키 없음', { SUPABASE_SERVICE_ROLE_KEY: '' }, 'SUPABASE_SERVICE_ROLE_KEY'],
    ['SEED_LAT 범위', { SEED_LAT: '85.0000001' }, 'SEED_LAT'],
    ['SEED_LAT 음수 범위', { SEED_LAT: '-86' }, 'SEED_LAT'],
    ['SEED_LAT 문자', { SEED_LAT: 'abc' }, 'SEED_LAT'],
    ['SEED_LNG 지수', { SEED_LNG: '1e2' }, 'SEED_LNG'],
    ['SEED_LNG 범위', { SEED_LNG: '-175.1' }, 'SEED_LNG'],
    ['SEED_LNG 날짜변경선', { SEED_LNG: '179.9' }, 'SEED_LNG'],
    ['SEED_DAYS 0', { SEED_DAYS: '0' }, 'SEED_DAYS'],
    ['SEED_DAYS 61', { SEED_DAYS: '61' }, 'SEED_DAYS'],
    ['SEED_DAYS 소수', { SEED_DAYS: '1.5' }, 'SEED_DAYS'],
  ])('%s → SeedConfigError(키 이름 포함, 키 값 없음)', (_, patch, key) => {
    const env = { ...BASE_ENV, ...patch };
    expect(() => parseSeedEnv(env)).toThrow(SeedConfigError);
    try {
      parseSeedEnv(env);
    } catch (error) {
      expect((error as Error).message).toContain(key);
      expect((error as Error).message).not.toContain('super-secret');
    }
  });
});

describe('parseSeedCommand', () => {
  it.each([
    [[], 'seed'],
    [['seed'], 'seed'],
    [['clear'], 'clear'],
  ])('%o → %s', (argv, command) => {
    expect(parseSeedCommand(argv)).toBe(command);
  });

  it.each([[['drop']], [['clear', 'seed']]])('%o → 사용법 오류', (argv) => {
    expect(() => parseSeedCommand(argv)).toThrow(SeedConfigError);
  });
});

describe('runSeedCommand', () => {
  function deps(env: NodeJS.ProcessEnv, argv: string[] = []) {
    const { client, queries } = fakeClient(happyResponder());
    const createClient = vi.fn(() => client);
    const log = vi.fn();
    const error = vi.fn();
    return {
      queries,
      createClient,
      log,
      error,
      run: () =>
        runSeedCommand({
          argv,
          env,
          createClient,
          now: () => new Date('2026-12-09T03:00:00Z'),
          log,
          error,
        }),
    };
  }

  it('NODE_ENV=production 이면 클라이언트를 만들지 않고 1', async () => {
    const d = deps({ ...BASE_ENV, NODE_ENV: 'production' });
    await expect(d.run()).resolves.toBe(1);
    expect(d.createClient).not.toHaveBeenCalled();
    expect(d.error).toHaveBeenCalledWith(expect.stringContaining('production'));
  });

  it('clear 도 production 이면 거부', async () => {
    const d = deps({ ...BASE_ENV, NODE_ENV: 'production' }, ['clear']);
    await expect(d.run()).resolves.toBe(1);
    expect(d.createClient).not.toHaveBeenCalled();
  });

  it('env 누락이면 클라이언트를 만들지 않고 1, 메시지에 키 값이 없다', async () => {
    const d = deps({
      SUPABASE_SERVICE_ROLE_KEY: 'super-secret-service-role-key',
    });
    await expect(d.run()).resolves.toBe(1);
    expect(d.createClient).not.toHaveBeenCalled();
    const message = String(d.error.mock.calls[0][0]);
    expect(message).toContain('SUPABASE_URL');
    expect(message).not.toContain('super-secret');
  });

  it.each([
    ['seed', [], undefined],
    ['seed', [], 'other.supabase.co'],
    ['clear', ['clear'], undefined],
    ['clear', ['clear'], 'other.supabase.co'],
  ])(
    '%s: SEED_TARGET_HOST 가 없거나(%o) 다르면 클라이언트를 만들지 않고 1',
    async (_, argv, target) => {
      const d = deps({ ...BASE_ENV, SEED_TARGET_HOST: target }, argv);
      await expect(d.run()).resolves.toBe(1);
      expect(d.createClient).not.toHaveBeenCalled();
      expect(d.log).not.toHaveBeenCalled();
      expect(String(d.error.mock.calls[0][0])).toContain('SEED_TARGET_HOST');
    },
  );

  it('SEED_TARGET_HOST 가 일치하면(대소문자 무시) 대상 호스트를 먼저 로그로 보이고 진행한다', async () => {
    const d = deps({ ...BASE_ENV, SEED_TARGET_HOST: 'LOCALHOST:54321' }, [
      'clear',
    ]);
    await expect(d.run()).resolves.toBe(0);
    expect(d.createClient).toHaveBeenCalledTimes(1);
    expect(d.log.mock.calls[0][0]).toBe('[seed] 대상: localhost:54321');
    for (const [message] of d.log.mock.calls) {
      expect(String(message)).not.toContain('super-secret');
    }
  });

  it('production 거부가 SEED_TARGET_HOST 검사보다 먼저다', async () => {
    const d = deps({
      ...BASE_ENV,
      SEED_TARGET_HOST: undefined,
      NODE_ENV: 'production',
    });
    await expect(d.run()).resolves.toBe(1);
    expect(String(d.error.mock.calls[0][0])).toContain('production');
  });

  it('잘못된 인자면 1', async () => {
    const d = deps({ ...BASE_ENV }, ['drop']);
    await expect(d.run()).resolves.toBe(1);
    expect(d.createClient).not.toHaveBeenCalled();
  });

  it('seed: URL·키로 클라이언트를 만들고 KST 오늘 기준으로 넣는다', async () => {
    const d = deps({ ...BASE_ENV, SEED_DAYS: '1' });
    await expect(d.run()).resolves.toBe(0);
    expect(d.createClient).toHaveBeenCalledWith(
      'http://localhost:54321',
      'super-secret-service-role-key',
    );
    const sessions = op(
      d.queries.find(
        (q) => q.table === 'store_sessions' && kind(q) === 'insert',
      )!,
      'insert',
    )?.args[0] as { session_date: string }[];
    expect(new Set(sessions.map((row) => row.session_date))).toEqual(
      new Set(['2026-12-08', '2026-12-09']),
    );
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining('2026-12-09'));
    expect(String(d.log.mock.calls[0][0])).not.toContain('super-secret');
  });

  it('clear: users 삭제 한 번만', async () => {
    const d = deps({ ...BASE_ENV }, ['clear']);
    await expect(d.run()).resolves.toBe(0);
    expect(d.queries.map((q) => [q.table, kind(q)])).toEqual([
      ['users', 'delete'],
    ]);
  });

  it('DB 오류면 1 과 오류 메시지', async () => {
    const { client } = fakeClient(() => ({
      data: null,
      error: { message: 'permission denied', code: '42501' },
    }));
    const error = vi.fn();
    await expect(
      runSeedCommand({
        argv: [],
        env: { ...BASE_ENV },
        createClient: () => client,
        log: vi.fn(),
        error,
      }),
    ).resolves.toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('42501'));
  });
});
