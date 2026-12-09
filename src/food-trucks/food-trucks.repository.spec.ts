import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  FoodTruckAlreadyExistsError,
  FoodTrucksRepository,
  ShareSlugTakenError,
  type FoodTruckRow,
} from './food-trucks.repository.js';

interface Call {
  method: string;
  args: unknown[];
}

interface FakeResult {
  data: unknown;
  error: unknown;
  count?: number | null;
}

/**
 * supabase-js 쿼리 빌더를 흉내 낸다. 호출을 기록하고, await 하면 정해 둔 결과를 돌려준다.
 * 결과를 여러 개 주면 `from()` 호출 순서대로 하나씩 쓴다(모자라면 마지막 결과를 다시 쓴다).
 */
function fakeClient(...results: FakeResult[]) {
  const calls: Call[] = [];
  let fromCount = 0;
  function builderFor(result: FakeResult) {
    const builder = Promise.resolve(result) as Promise<unknown> &
      Record<string, unknown>;
    for (const method of [
      'select',
      'insert',
      'update',
      'eq',
      'maybeSingle',
      'single',
    ]) {
      builder[method] = (...args: unknown[]) => {
        calls.push({ method, args });
        return builder;
      };
    }
    return builder;
  }
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      const result = results[Math.min(fromCount, results.length - 1)];
      fromCount += 1;
      return builderFor(result);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row: FoodTruckRow = {
  id: 1,
  owner_id: 7,
  name: '타코야끼 달인',
  description: '겉바속촉 타코야끼',
  share_slug: 'a1b2c3d4e5',
  created_at: '2026-12-08T00:00:00.000Z',
  updated_at: '2026-12-08T00:00:00.000Z',
};

const input = { ownerId: 7, name: '타코야끼 달인', shareSlug: 'a1b2c3d4e5' };

describe('FoodTrucksRepository', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('findByOwnerId 는 owner_id 로 조회해 camelCase 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const foodTruck = await new FoodTrucksRepository(client).findByOwnerId(7);

    expect(foodTruck).toEqual({
      id: 1,
      ownerId: 7,
      name: '타코야끼 달인',
      description: '겉바속촉 타코야끼',
      shareSlug: 'a1b2c3d4e5',
      createdAt: new Date('2026-12-08T00:00:00.000Z'),
      updatedAt: new Date('2026-12-08T00:00:00.000Z'),
    });
    expect(calls).toContainEqual({ method: 'from', args: ['food_trucks'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['owner_id', 7] });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it('findById 는 id 로 조회해 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const foodTruck = await new FoodTrucksRepository(client).findById(1);

    expect(foodTruck?.id).toBe(1);
    expect(foodTruck?.ownerId).toBe(7);
    expect(calls).toContainEqual({ method: 'from', args: ['food_trucks'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it('findById 는 행이 없으면 null', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(
      new FoodTrucksRepository(client).findById(1),
    ).resolves.toBeNull();
  });

  it('findByOwnerId 는 행이 없으면 null', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(
      new FoodTrucksRepository(client).findByOwnerId(7),
    ).resolves.toBeNull();
  });

  it('findTodaySession 은 트럭·날짜로 상태·위치·세션 메뉴 수를 한 번에 조회한다', async () => {
    const { client, calls } = fakeClient({
      data: {
        status: 'open',
        location_label: '행복아파트 정문 앞',
        session_menus: [{ count: 3 }],
      },
      error: null,
    });

    const session = await new FoodTrucksRepository(client).findTodaySession(
      1,
      '2026-12-08',
    );

    expect(session).toEqual({
      status: 'open',
      locationLabel: '행복아파트 정문 앞',
      menuCount: 3,
    });
    expect(calls.filter((c) => c.method === 'from')).toEqual([
      { method: 'from', args: ['store_sessions'] },
    ]);
    expect(calls).toContainEqual({
      method: 'select',
      args: ['status, location_label, session_menus(count)'],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 1] });
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['session_date', '2026-12-08'],
    });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it.each<[string, unknown, number]>([
    ['숫자 count', [{ count: 2 }], 2],
    ['문자열 count', [{ count: '5' }], 5],
    ['빈 배열', [], 0],
    ['null', null, 0],
    ['숫자로 바꿀 수 없는 문자열', [{ count: 'abc' }], 0],
    ['음수', [{ count: -1 }], 0],
  ])(
    'findTodaySession 은 open·closed 세션의 session_menus(count) 가 %s 이면 menuCount %i',
    async (_label, sessionMenus, expected) => {
      const { client } = fakeClient({
        data: {
          status: 'closed',
          location_label: null,
          session_menus: sessionMenus,
        },
        error: null,
      });

      const session = await new FoodTrucksRepository(client).findTodaySession(
        1,
        '2026-12-08',
      );

      expect(session).toEqual({
        status: 'closed',
        locationLabel: null,
        menuCount: expected,
      });
    },
  );

  it('findTodaySession 은 preparing 세션이면 스냅샷 대신 트럭의 판매 중 메뉴 수를 센다', async () => {
    const { client, calls } = fakeClient(
      {
        data: {
          status: 'preparing',
          location_label: null,
          session_menus: [{ count: 9 }],
        },
        error: null,
      },
      { data: null, error: null, count: 2 },
    );

    const session = await new FoodTrucksRepository(client).findTodaySession(
      1,
      '2026-12-08',
    );

    expect(session).toEqual({
      status: 'preparing',
      locationLabel: null,
      menuCount: 2,
    });
    expect(calls.filter((c) => c.method === 'from')).toEqual([
      { method: 'from', args: ['store_sessions'] },
      { method: 'from', args: ['menus'] },
    ]);
    expect(calls).toContainEqual({
      method: 'select',
      args: ['id', { count: 'exact', head: true }],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['is_active', true] });
    expect(
      calls.filter((c) => c.method === 'eq' && c.args[0] === 'food_truck_id'),
    ).toEqual([
      { method: 'eq', args: ['food_truck_id', 1] },
      { method: 'eq', args: ['food_truck_id', 1] },
    ]);
  });

  it.each<[string, number | null]>([
    ['null', null],
    ['음수', -1],
  ])(
    'findTodaySession 은 preparing 세션의 판매 중 메뉴 count 가 %s 이면 0',
    async (_label, count) => {
      const { client } = fakeClient(
        {
          data: {
            status: 'preparing',
            location_label: '행복아파트 정문 앞',
            session_menus: [],
          },
          error: null,
        },
        { data: null, error: null, count },
      );

      const session = await new FoodTrucksRepository(client).findTodaySession(
        1,
        '2026-12-08',
      );

      expect(session?.menuCount).toBe(0);
    },
  );

  it('findTodaySession 은 open·closed 세션이면 menus 를 세지 않는다', async () => {
    const { client, calls } = fakeClient({
      data: { status: 'open', location_label: null, session_menus: [] },
      error: null,
    });

    await new FoodTrucksRepository(client).findTodaySession(1, '2026-12-08');

    expect(calls.filter((c) => c.method === 'from')).toEqual([
      { method: 'from', args: ['store_sessions'] },
    ]);
  });

  it('findTodaySession 은 판매 중 메뉴 수를 세다 DB 오류가 나면 원문 없이 500', async () => {
    const { client } = fakeClient(
      {
        data: { status: 'preparing', location_label: null, session_menus: [] },
        error: null,
      },
      {
        data: null,
        error: { message: 'menus broken (secret detail)', code: '42P01' },
      },
    );

    const error = await new FoodTrucksRepository(client)
      .findTodaySession(1, '2026-12-08')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(
      JSON.stringify((error as InternalServerErrorException).getResponse()),
    ).not.toContain('secret detail');
  });

  it('findTodaySession 은 세션이 없으면 null', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(
      new FoodTrucksRepository(client).findTodaySession(1, '2026-12-08'),
    ).resolves.toBeNull();
  });

  it('create 는 snake_case 로 넣고 만든 행을 돌려준다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const foodTruck = await new FoodTrucksRepository(client).create(input);

    expect(foodTruck.id).toBe(1);
    expect(calls).toContainEqual({ method: 'from', args: ['food_trucks'] });
    expect(calls).toContainEqual({
      method: 'insert',
      args: [
        {
          owner_id: 7,
          name: '타코야끼 달인',
          description: null,
          share_slug: 'a1b2c3d4e5',
        },
      ],
    });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    expect(calls.some((c) => c.method === 'single')).toBe(true);
  });

  it('create 는 소개글을 description 으로 넣는다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    await new FoodTrucksRepository(client).create({
      ...input,
      description: '겉바속촉 타코야끼',
    });

    expect(calls).toContainEqual({
      method: 'insert',
      args: [
        {
          owner_id: 7,
          name: '타코야끼 달인',
          description: '겉바속촉 타코야끼',
          share_slug: 'a1b2c3d4e5',
        },
      ],
    });
  });

  it('행의 description 이 null 이면 도메인 모델도 null', async () => {
    const { client } = fakeClient({
      data: { ...row, description: null },
      error: null,
    });

    const foodTruck = await new FoodTrucksRepository(client).findById(1);

    expect(foodTruck?.description).toBeNull();
  });

  it('update 는 id 로 좁혀 name·description 만 바꾸고 바꾼 행을 돌려준다(share_slug·owner_id 는 보내지 않음)', async () => {
    const updatedRow: FoodTruckRow = {
      ...row,
      name: '새 이름',
      description: null,
    };
    const { client, calls } = fakeClient({ data: [updatedRow], error: null });

    const foodTruck = await new FoodTrucksRepository(client).update(1, {
      name: '새 이름',
      description: null,
    });

    expect(foodTruck).toMatchObject({
      id: 1,
      name: '새 이름',
      description: null,
      shareSlug: 'a1b2c3d4e5',
    });
    expect(calls).toContainEqual({ method: 'from', args: ['food_trucks'] });
    expect(calls).toContainEqual({
      method: 'update',
      args: [{ name: '새 이름', description: null }],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
  });

  it('update 는 바꾼 행이 없으면 null', async () => {
    const { client } = fakeClient({ data: [], error: null });

    await expect(
      new FoodTrucksRepository(client).update(1, {
        name: '새 이름',
        description: null,
      }),
    ).resolves.toBeNull();
  });

  it('create 는 owner 제약 위반(23505)이면 원문 없이 FoodTruckAlreadyExistsError', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "food_trucks_owner_id_key"',
        details: 'Key (owner_id)=(7) already exists.',
      },
    });

    const error = await new FoodTrucksRepository(client)
      .create(input)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FoodTruckAlreadyExistsError);
    expect((error as Error).message).not.toContain('food_trucks_owner_id_key');
    expect((error as Error).message).not.toContain('already exists');
  });

  it('create 는 share_slug 제약 위반(23505)이면 ShareSlugTakenError', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "food_trucks_share_slug_key"',
        details: 'Key (share_slug)=(a1b2c3d4e5) already exists.',
      },
    });

    await expect(
      new FoodTrucksRepository(client).create(input),
    ).rejects.toBeInstanceOf(ShareSlugTakenError);
  });

  it('create 는 message 에 제약 이름이 없어도 details 에 있으면 구분한다', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint',
        details: 'constraint "food_trucks_share_slug_key"',
      },
    });

    await expect(
      new FoodTrucksRepository(client).create(input),
    ).rejects.toBeInstanceOf(ShareSlugTakenError);
  });

  it('create 는 알 수 없는 제약의 23505 면 원문 없이 500', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key on other_key (secret detail)',
      },
    });

    const error = await new FoodTrucksRepository(client)
      .create(input)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(
      JSON.stringify((error as InternalServerErrorException).getResponse()),
    ).not.toContain('secret detail');
  });

  it.each<[string, (repo: FoodTrucksRepository) => Promise<unknown>]>([
    ['findById', (repo) => repo.findById(1)],
    ['findByOwnerId', (repo) => repo.findByOwnerId(1)],
    ['create', (repo) => repo.create(input)],
    [
      'update',
      (repo) => repo.update(1, { name: '새 이름', description: null }),
    ],
    ['findTodaySession', (repo) => repo.findTodaySession(1, '2026-12-08')],
  ])(
    '%s 는 Supabase 오류를 원문 없이 InternalServerErrorException 으로 바꾼다',
    async (_name, run) => {
      const secret = 'relation "food_trucks" does not exist (secret detail)';
      const { client } = fakeClient({
        data: null,
        error: { message: secret, code: '42P01' },
      });

      const error = await run(new FoodTrucksRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as Error).message).not.toContain('secret detail');
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
    },
  );
});
