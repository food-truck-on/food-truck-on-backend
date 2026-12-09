import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MenuRow } from '../menus/menus.repository.js';
import {
  MenuImportRejectedError,
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
  SessionOpenRejectedError,
  SessionsRepository,
  type SessionMenuRow,
  type StoreSessionRow,
} from './sessions.repository.js';

interface Call {
  method: string;
  args: unknown[];
}

/** supabase-js 쿼리 빌더를 흉내 낸다. 호출을 기록하고, await 하면 정해 둔 결과를 돌려준다. */
function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const builder = Promise.resolve(result) as Promise<unknown> &
    Record<string, unknown>;
  for (const method of [
    'select',
    'insert',
    'update',
    'delete',
    'eq',
    'neq',
    'in',
    'order',
    'maybeSingle',
    'single',
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
    rpc: (fn: string, params: unknown) => {
      calls.push({ method: 'rpc', args: [fn, params] });
      return Promise.resolve(result);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row: StoreSessionRow = {
  id: 10,
  food_truck_id: 3,
  session_date: '2026-12-09',
  status: 'preparing',
  location_id: null,
  location_label: null,
  latitude: null,
  longitude: null,
  open_time: null,
  close_time: null,
  opened_at: null,
  closed_at: null,
  created_at: '2026-12-09T00:00:00.000Z',
  updated_at: '2026-12-09T00:00:00.000Z',
};

const menuRow: SessionMenuRow = {
  id: 21,
  session_id: 10,
  menu_id: 1,
  name: '타코야끼 8알',
  price: 5000,
  created_at: '2026-12-09T01:00:00.000Z',
};

const input = { foodTruckId: 3, sessionDate: '2026-12-09' };

const locationPatch = {
  locationId: 4,
  locationLabel: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  openTime: '11:00',
  closeTime: null,
};

describe('SessionsRepository', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('findById 는 id 로 조회해 camelCase 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const session = await new SessionsRepository(client).findById(10);

    expect(session).toEqual({
      id: 10,
      foodTruckId: 3,
      sessionDate: '2026-12-09',
      status: 'preparing',
      locationId: null,
      locationLabel: null,
      latitude: null,
      longitude: null,
      openTime: null,
      closeTime: null,
      openedAt: null,
      closedAt: null,
      createdAt: new Date('2026-12-09T00:00:00.000Z'),
      updatedAt: new Date('2026-12-09T00:00:00.000Z'),
    });
    expect(calls).toContainEqual({ method: 'from', args: ['store_sessions'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 10] });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it('위치·시간·오픈 값이 있으면 숫자·Date 로 바꾼다(numeric 문자열 포함)', async () => {
    const { client } = fakeClient({
      data: {
        ...row,
        status: 'open',
        location_id: '4',
        location_label: '행복아파트 정문 앞',
        latitude: '37.5665000',
        longitude: 126.978,
        open_time: '11:00:00',
        close_time: '20:00:00',
        opened_at: '2026-12-09T02:00:00.000Z',
      },
      error: null,
    });

    const session = await new SessionsRepository(client).findById(10);

    expect(session).toMatchObject({
      status: 'open',
      locationId: 4,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.5665,
      longitude: 126.978,
      openTime: '11:00:00',
      closeTime: '20:00:00',
      openedAt: new Date('2026-12-09T02:00:00.000Z'),
      closedAt: null,
    });
  });

  it.each<[string, (repo: SessionsRepository) => Promise<unknown>]>([
    ['findById', (repo) => repo.findById(10)],
    [
      'findByFoodTruckAndDate',
      (repo) => repo.findByFoodTruckAndDate(3, '2026-12-09'),
    ],
  ])('%s 는 행이 없으면 null', async (_name, run) => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(run(new SessionsRepository(client))).resolves.toBeNull();
  });

  it('findByFoodTruckAndDate 는 트럭·날짜로 하나를 조회한다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const session = await new SessionsRepository(client).findByFoodTruckAndDate(
      3,
      '2026-12-09',
    );

    expect(session?.id).toBe(10);
    expect(calls).toContainEqual({ method: 'from', args: ['store_sessions'] });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['session_date', '2026-12-09'],
    });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it('create 는 preparing 상태로 snake_case 로 넣고 만든 행을 돌려준다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const session = await new SessionsRepository(client).create(input);

    expect(session.id).toBe(10);
    expect(session.status).toBe('preparing');
    expect(calls).toContainEqual({ method: 'from', args: ['store_sessions'] });
    expect(calls).toContainEqual({
      method: 'insert',
      args: [
        { food_truck_id: 3, session_date: '2026-12-09', status: 'preparing' },
      ],
    });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    expect(calls.some((c) => c.method === 'single')).toBe(true);
  });

  it('create 는 (트럭, 날짜) 제약 위반(23505)이면 원문 없이 SessionAlreadyExistsError', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "store_sessions_food_truck_id_session_date_key"',
        details:
          'Key (food_truck_id, session_date)=(3, 2026-12-09) already exists.',
      },
    });

    const error = await new SessionsRepository(client)
      .create(input)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SessionAlreadyExistsError);
    expect((error as Error).message).not.toContain('store_sessions_');
    expect((error as Error).message).not.toContain('already exists');
    expect(logError).not.toHaveBeenCalled();
  });

  it('create 는 message 에 제약 이름이 없어도 details 에 있으면 구분한다', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint',
        details: 'constraint "store_sessions_food_truck_id_session_date_key"',
      },
    });

    await expect(
      new SessionsRepository(client).create(input),
    ).rejects.toBeInstanceOf(SessionAlreadyExistsError);
  });

  it('create 는 알 수 없는 제약의 23505 면 원문 없이 500', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key on other_key (secret detail)',
      },
    });

    const error = await new SessionsRepository(client)
      .create(input)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(
      JSON.stringify((error as InternalServerErrorException).getResponse()),
    ).not.toContain('secret detail');
  });

  it('listSessionMenus 는 세션의 스냅샷을 id 오름차순으로 조회해 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({
      data: [menuRow, { ...menuRow, id: 22, menu_id: null, name: '지운 메뉴' }],
      error: null,
    });

    const menus = await new SessionsRepository(client).listSessionMenus(10);

    expect(menus).toEqual([
      {
        id: 21,
        sessionId: 10,
        menuId: 1,
        name: '타코야끼 8알',
        price: 5000,
        createdAt: new Date('2026-12-09T01:00:00.000Z'),
      },
      expect.objectContaining({ id: 22, menuId: null, name: '지운 메뉴' }),
    ]);
    expect(calls).toContainEqual({ method: 'from', args: ['session_menus'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['session_id', 10] });
    expect(calls).toContainEqual({
      method: 'order',
      args: ['id', { ascending: true }],
    });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('listSessionMenus 는 결과가 %s 이면 빈 배열', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new SessionsRepository(client).listSessionMenus(10),
    ).resolves.toEqual([]);
  });

  it('updateLocation 은 종료되지 않은 세션만 조건부로 갱신하고 갱신된 행을 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: [
        {
          ...row,
          location_id: 4,
          location_label: '행복아파트 정문 앞',
          latitude: '37.1234567',
          longitude: '127.1234567',
          open_time: '11:00:00',
          close_time: null,
        },
      ],
      error: null,
    });

    const session = await new SessionsRepository(client).updateLocation(
      10,
      locationPatch,
    );

    expect(session).toMatchObject({
      id: 10,
      locationId: 4,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      openTime: '11:00:00',
      closeTime: null,
    });
    expect(calls.map((c) => c.method)).toEqual([
      'from',
      'update',
      'eq',
      'neq',
      'select',
    ]);
    expect(calls).toContainEqual({ method: 'from', args: ['store_sessions'] });
    expect(calls).toContainEqual({
      method: 'update',
      args: [
        {
          location_id: 4,
          location_label: '행복아파트 정문 앞',
          latitude: 37.1234567,
          longitude: 127.1234567,
          open_time: '11:00',
          close_time: null,
        },
      ],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 10] });
    expect(calls).toContainEqual({ method: 'neq', args: ['status', 'closed'] });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
  });

  it('updateLocation 은 시간이 undefined 면 그 컬럼을 넣지 않는다(기존 값 유지)', async () => {
    const { client, calls } = fakeClient({ data: [row], error: null });

    await new SessionsRepository(client).updateLocation(10, {
      locationId: null,
      locationLabel: '직접 입력',
      latitude: 1,
      longitude: 2,
    });

    expect(calls).toContainEqual({
      method: 'update',
      args: [
        {
          location_id: null,
          location_label: '직접 입력',
          latitude: 1,
          longitude: 2,
        },
      ],
    });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])(
    'updateLocation 은 갱신된 행이 %s 이면 null(없거나 이미 종료)',
    async (_label, data) => {
      const { client } = fakeClient({ data, error: null });

      await expect(
        new SessionsRepository(client).updateLocation(10, locationPatch),
      ).resolves.toBeNull();
    },
  );

  it('updateLocation 은 장소 FK 위반(23503)이면 원문 없이 SessionLocationNotFoundError', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '23503',
        message:
          'insert or update on table "store_sessions" violates foreign key constraint "store_sessions_location_id_fkey"',
        details: 'Key (location_id)=(4) is not present in table "locations".',
      },
    });

    const error = await new SessionsRepository(client)
      .updateLocation(10, locationPatch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SessionLocationNotFoundError);
    expect((error as Error).message).not.toContain('store_sessions_');
    expect(logError).not.toHaveBeenCalled();
  });

  it('updateLocation 은 알 수 없는 제약의 23503 이면 원문 없이 500', async () => {
    const { client } = fakeClient({
      data: null,
      error: { code: '23503', message: 'other_fkey (secret detail)' },
    });

    const error = await new SessionsRepository(client)
      .updateLocation(10, locationPatch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(
      JSON.stringify((error as InternalServerErrorException).getResponse()),
    ).not.toContain('secret detail');
  });

  it('markClosed 는 open 세션만 조건부로 closed·closed_at 으로 바꾼다', async () => {
    const closedAt = new Date('2026-12-09T12:00:00.000Z');
    const { client, calls } = fakeClient({
      data: [{ ...row, status: 'closed', closed_at: closedAt.toISOString() }],
      error: null,
    });

    const session = await new SessionsRepository(client).markClosed(
      10,
      closedAt,
    );

    expect(session).toMatchObject({ id: 10, status: 'closed', closedAt });
    expect(calls).toEqual([
      { method: 'from', args: ['store_sessions'] },
      {
        method: 'update',
        args: [{ status: 'closed', closed_at: '2026-12-09T12:00:00.000Z' }],
      },
      { method: 'eq', args: ['id', 10] },
      { method: 'eq', args: ['status', 'open'] },
      { method: 'select', args: ['*'] },
    ]);
  });

  it.each<[string, (repo: SessionsRepository) => Promise<unknown>, unknown]>([
    ['markClosed', (repo) => repo.markClosed(10, new Date()), []],
    ['markClosed', (repo) => repo.markClosed(10, new Date()), null],
  ])('%s 는 갱신된 행이 없으면(%#) null', async (_name, run, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(run(new SessionsRepository(client))).resolves.toBeNull();
  });

  it('openWithSnapshot 은 open_store_session 을 세션 id·오픈 시각(ISO)으로 한 번 부르고 갱신된 행을 바꿔 돌려준다', async () => {
    const openedAt = new Date('2026-12-09T02:00:00.000Z');
    const { client, calls } = fakeClient({
      data: [
        {
          ...row,
          status: 'open',
          latitude: '37.1234567',
          longitude: '127.1234567',
          opened_at: '2026-12-09T02:00:00+00:00',
        },
      ],
      error: null,
    });

    const session = await new SessionsRepository(client).openWithSnapshot(
      10,
      openedAt,
    );

    expect(session).toMatchObject({
      id: 10,
      status: 'open',
      openedAt,
      latitude: 37.1234567,
      longitude: 127.1234567,
    });
    expect(calls).toEqual([
      {
        method: 'rpc',
        args: [
          'open_store_session',
          { p_session_id: 10, p_opened_at: '2026-12-09T02:00:00.000Z' },
        ],
      },
    ]);
  });

  it('openWithSnapshot 은 결과가 단일 객체여도 세션으로 바꾼다', async () => {
    const { client } = fakeClient({
      data: { ...row, status: 'open', opened_at: '2026-12-09T02:00:00Z' },
      error: null,
    });

    await expect(
      new SessionsRepository(client).openWithSnapshot(10, new Date()),
    ).resolves.toMatchObject({ id: 10, status: 'open' });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])(
    'openWithSnapshot 은 돌려받은 행이 %s 이면 로그 남기고 500',
    async (_label, data) => {
      const { client } = fakeClient({ data, error: null });

      const error = await new SessionsRepository(client)
        .openWithSnapshot(10, new Date())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect(logError).toHaveBeenCalledWith(
        expect.stringMatching(/^open_store_session\.openWithSnapshot 실패/),
      );
    },
  );

  it.each([
    'SESSION_NOT_FOUND',
    'SESSION_NOT_PREPARING',
    'SESSION_MENU_REQUIRED',
  ])(
    'openWithSnapshot 은 P0001 %s 를 SessionOpenRejectedError 로 바꾼다(500 로그 없음)',
    async (token) => {
      const { client } = fakeClient({
        data: null,
        error: { code: 'P0001', message: token },
      });

      const error = await new SessionsRepository(client)
        .openWithSnapshot(10, new Date())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SessionOpenRejectedError);
      expect((error as SessionOpenRejectedError).reason).toBe(token);
      expect(logError).not.toHaveBeenCalled();
    },
  );

  const menuRowOf = (
    id: number,
    overrides: Partial<MenuRow> = {},
  ): MenuRow => ({
    id,
    food_truck_id: 3,
    name: `메뉴 ${id}`,
    price: 5000,
    sold_out_date: null,
    is_active: true,
    created_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    ...overrides,
  });

  it('importYesterdayMenus 는 import_yesterday_menus 를 세션 id 로 한 번 부르고 메뉴 행을 id 오름차순 도메인 모델로 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: [
        menuRowOf(7, { price: '6000' as unknown as number }),
        menuRowOf(2, { sold_out_date: '2026-12-09' }),
      ],
      error: null,
    });

    const menus = await new SessionsRepository(client).importYesterdayMenus(10);

    expect(menus).toEqual([
      {
        id: 2,
        foodTruckId: 3,
        name: '메뉴 2',
        price: 5000,
        soldOutDate: '2026-12-09',
        isActive: true,
        createdAt: new Date('2026-12-09T00:00:00.000Z'),
        updatedAt: new Date('2026-12-09T00:00:00.000Z'),
      },
      expect.objectContaining({ id: 7, price: 6000 }),
    ]);
    expect(calls).toEqual([
      { method: 'rpc', args: ['import_yesterday_menus', { p_session_id: 10 }] },
    ]);
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('importYesterdayMenus 는 결과가 %s 이면 빈 배열', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new SessionsRepository(client).importYesterdayMenus(10),
    ).resolves.toEqual([]);
  });

  it.each(['SESSION_NOT_FOUND', 'IMPORT_NOT_PREPARING'])(
    'importYesterdayMenus 는 P0001 %s 를 MenuImportRejectedError 로 바꾼다(500 로그 없음)',
    async (token) => {
      const { client } = fakeClient({
        data: null,
        error: { code: 'P0001', message: token },
      });

      const error = await new SessionsRepository(client)
        .importYesterdayMenus(10)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MenuImportRejectedError);
      expect((error as MenuImportRejectedError).reason).toBe(token);
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it.each<
    [
      string,
      string,
      (repo: SessionsRepository) => Promise<unknown>,
      { code: string; message: string },
    ]
  >([
    [
      'openWithSnapshot',
      '알 수 없는 P0001 토큰',
      (repo) => repo.openWithSnapshot(10, new Date()),
      { code: 'P0001', message: 'SOMETHING_ELSE (secret detail)' },
    ],
    [
      'openWithSnapshot',
      '가져오기 전용 토큰',
      (repo) => repo.openWithSnapshot(10, new Date()),
      { code: 'P0001', message: 'IMPORT_NOT_PREPARING' },
    ],
    [
      'openWithSnapshot',
      'P0001 이 아닌 코드의 토큰 메시지',
      (repo) => repo.openWithSnapshot(10, new Date()),
      { code: '42883', message: 'SESSION_NOT_PREPARING' },
    ],
    [
      'importYesterdayMenus',
      '알 수 없는 P0001 토큰',
      (repo) => repo.importYesterdayMenus(10),
      { code: 'P0001', message: 'SOMETHING_ELSE (secret detail)' },
    ],
    [
      'importYesterdayMenus',
      '오픈 전용 토큰',
      (repo) => repo.importYesterdayMenus(10),
      { code: 'P0001', message: 'SESSION_MENU_REQUIRED' },
    ],
    [
      'importYesterdayMenus',
      '함수 없음(마이그레이션 미적용)',
      (repo) => repo.importYesterdayMenus(10),
      {
        code: 'PGRST202',
        message: 'Could not find the function (secret detail)',
      },
    ],
  ])(
    '%s 는 %s 이면 원문 없는 500 이고 로그에 남긴다',
    async (name, _label, run, dbError) => {
      const { client } = fakeClient({ data: null, error: dbError });

      const error = await run(new SessionsRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining(`.${name} 실패: code=${dbError.code}`),
      );
    },
  );

  it.each<[string, string, (repo: SessionsRepository) => Promise<unknown>]>([
    ['findById', 'store_sessions', (repo) => repo.findById(10)],
    [
      'findByFoodTruckAndDate',
      'store_sessions',
      (repo) => repo.findByFoodTruckAndDate(3, '2026-12-09'),
    ],
    ['create', 'store_sessions', (repo) => repo.create(input)],
    [
      'updateLocation',
      'store_sessions',
      (repo) => repo.updateLocation(10, locationPatch),
    ],
    ['listSessionMenus', 'session_menus', (repo) => repo.listSessionMenus(10)],
    ['markClosed', 'store_sessions', (repo) => repo.markClosed(10, new Date())],
    [
      'openWithSnapshot',
      'open_store_session',
      (repo) => repo.openWithSnapshot(10, new Date()),
    ],
    [
      'importYesterdayMenus',
      'import_yesterday_menus',
      (repo) => repo.importYesterdayMenus(10),
    ],
  ])(
    '%s 는 Supabase 오류를 원문 없이 InternalServerErrorException 으로 바꾸고 로그에 남긴다',
    async (name, table, run) => {
      const secret = 'relation does not exist (secret detail)';
      const { client } = fakeClient({
        data: null,
        error: { message: secret, code: '42P01' },
      });

      const error = await run(new SessionsRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as Error).message).not.toContain('secret detail');
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
      expect(logError).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`^${table}\\.${name} 실패: code=42P01`),
        ),
      );
    },
  );
});
