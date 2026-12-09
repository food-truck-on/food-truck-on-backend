import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MockInstance } from 'vitest';
import {
  CustomerRepository,
  DETAIL_FOOD_TRUCK_COLUMNS,
  DETAIL_MENU_COLUMNS,
  DETAIL_SESSION_COLUMNS,
  DETAIL_SESSION_MENU_COLUMNS,
  MENU_SOLD_OUT_COLUMNS,
  NEARBY_CANDIDATE_COLUMNS,
  NEARBY_MAX_CANDIDATES,
  type NearbyCandidateRow,
} from './customer.repository.js';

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
    'eq',
    'in',
    'not',
    'gte',
    'lte',
    'order',
    'limit',
    'maybeSingle',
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
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row = (
  overrides: Partial<NearbyCandidateRow> = {},
): NearbyCandidateRow => ({
  food_truck_id: 3,
  status: 'open',
  location_label: '행복아파트 정문 앞',
  latitude: '37.1234567',
  longitude: '127.1234567',
  open_time: '16:00:00',
  close_time: null,
  food_trucks: { id: 3, share_slug: 'takoyaki-dalin', name: '타코야끼 달인' },
  ...overrides,
});

const BOX = {
  minLatitude: 37.1,
  maxLatitude: 37.2,
  longitude: { min: 127.1, max: 127.2 },
};

describe('CustomerRepository', () => {
  let logError: MockInstance<Logger['error']>;
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('findTodayCandidates', () => {
    it('오늘·preparing/open·좌표 있음·상자 안 세션을 트럭 임베드와 함께 id 순으로 조회한다', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      expect(calls).toEqual([
        { method: 'from', args: ['store_sessions'] },
        { method: 'select', args: [NEARBY_CANDIDATE_COLUMNS] },
        { method: 'eq', args: ['session_date', '2026-12-09'] },
        { method: 'in', args: ['status', ['preparing', 'open']] },
        { method: 'not', args: ['latitude', 'is', null] },
        { method: 'not', args: ['longitude', 'is', null] },
        { method: 'gte', args: ['latitude', 37.1] },
        { method: 'lte', args: ['latitude', 37.2] },
        { method: 'gte', args: ['longitude', 127.1] },
        { method: 'lte', args: ['longitude', 127.2] },
        { method: 'order', args: ['id', { ascending: true }] },
        { method: 'limit', args: [1000] },
      ]);
      expect(NEARBY_CANDIDATE_COLUMNS).toContain(
        'food_trucks(id, share_slug, name)',
      );
      expect(NEARBY_CANDIDATE_COLUMNS).not.toContain('owner_id');
    });

    it('상자에 경도 범위가 없으면 경도로 거르지 않는다', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await new CustomerRepository(client).findTodayCandidates('2026-12-09', {
        ...BOX,
        longitude: null,
      });

      const filters = calls.filter(
        (c) => c.method === 'gte' || c.method === 'lte',
      );
      expect(filters).toEqual([
        { method: 'gte', args: ['latitude', 37.1] },
        { method: 'lte', args: ['latitude', 37.2] },
      ]);
    });

    it('numeric 문자열 좌표를 number 로, 임베드 트럭을 camelCase 로 바꾼다', async () => {
      const { client } = fakeClient({ data: [row()], error: null });

      const result = await new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      expect(result).toEqual([
        {
          foodTruckId: 3,
          status: 'open',
          locationLabel: '행복아파트 정문 앞',
          latitude: 37.1234567,
          longitude: 127.1234567,
          openTime: '16:00:00',
          closeTime: null,
          foodTruck: {
            id: 3,
            shareSlug: 'takoyaki-dalin',
            name: '타코야끼 달인',
          },
        },
      ]);
    });

    it('임베드가 배열로 오면 첫 항목을, 비어 있거나 null 이면 null 을 쓴다', async () => {
      const truck = { id: 4, share_slug: 'tteok', name: '떡볶이' };
      const { client } = fakeClient({
        data: [
          row({ food_truck_id: 4, food_trucks: [truck] }),
          row({ food_truck_id: 5, food_trucks: [] }),
          row({ food_truck_id: 6, food_trucks: null }),
        ],
        error: null,
      });

      const result = await new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      expect(result.map((c) => c.foodTruck)).toEqual([
        { id: 4, shareSlug: 'tteok', name: '떡볶이' },
        null,
        null,
      ]);
    });

    it('데이터가 null 이면 빈 배열', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new CustomerRepository(client).findTodayCandidates('2026-12-09', BOX),
      ).resolves.toEqual([]);
    });

    it(`${NEARBY_MAX_CANDIDATES}개를 넘으면 경고 로그를 남기고 ${NEARBY_MAX_CANDIDATES}개로 자른다`, async () => {
      const rows = Array.from({ length: NEARBY_MAX_CANDIDATES + 1 }, (_, i) =>
        row({ food_truck_id: i + 1 }),
      );
      const { client } = fakeClient({ data: rows, error: null });

      const result = await new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      expect(NEARBY_MAX_CANDIDATES).toBe(999);
      expect(result).toHaveLength(NEARBY_MAX_CANDIDATES);
      expect(result.at(-1)?.foodTruckId).toBe(NEARBY_MAX_CANDIDATES);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('999'));
    });

    it(`정확히 ${NEARBY_MAX_CANDIDATES}개면 경고하지 않는다`, async () => {
      const rows = Array.from({ length: NEARBY_MAX_CANDIDATES }, (_, i) =>
        row({ food_truck_id: i + 1 }),
      );
      const { client } = fakeClient({ data: rows, error: null });

      const result = await new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      expect(result).toHaveLength(NEARBY_MAX_CANDIDATES);
      expect(warn).not.toHaveBeenCalled();
    });

    it('DB 오류는 원문을 로그로만 남기고 500 으로 바꾼다', async () => {
      const { client } = fakeClient({
        data: null,
        error: { message: 'secret db detail', code: 'XX000' },
      });

      const promise = new CustomerRepository(client).findTodayCandidates(
        '2026-12-09',
        BOX,
      );

      await expect(promise).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      await expect(promise).rejects.not.toHaveProperty(
        'message',
        expect.stringContaining('secret'),
      );
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining('secret db detail'),
      );
    });
  });

  /** 각 상세 조회의 DB 오류를 원문 없이 500 으로 바꾸는지 확인한다. */
  async function expectHidden500(
    call: (repo: CustomerRepository) => Promise<unknown>,
    table: string,
  ) {
    const { client } = fakeClient({
      data: null,
      error: { message: 'secret db detail', code: 'XX000' },
    });

    const promise = call(new CustomerRepository(client));

    await expect(promise).rejects.toBeInstanceOf(InternalServerErrorException);
    await expect(promise).rejects.not.toHaveProperty(
      'message',
      expect.stringContaining('secret'),
    );
    expect(logError).toHaveBeenCalledWith(expect.stringContaining(`${table}.`));
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('secret db detail'),
    );
  }

  describe('findFoodTruckByShareSlug', () => {
    it('share_slug 로 id·name·description 만 읽는다(owner_id 제외)', async () => {
      const { client, calls } = fakeClient({
        data: { id: '3', name: '타코야끼 달인', description: '겉바속촉' },
        error: null,
      });

      const result = await new CustomerRepository(
        client,
      ).findFoodTruckByShareSlug('a1b2c3d4e5');

      expect(result).toEqual({
        id: 3,
        name: '타코야끼 달인',
        description: '겉바속촉',
      });
      expect(calls).toEqual([
        { method: 'from', args: ['food_trucks'] },
        { method: 'select', args: [DETAIL_FOOD_TRUCK_COLUMNS] },
        { method: 'eq', args: ['share_slug', 'a1b2c3d4e5'] },
        { method: 'maybeSingle', args: [] },
      ]);
      expect(DETAIL_FOOD_TRUCK_COLUMNS).toBe('id, name, description');
    });

    it('소개글이 없으면 description 은 null', async () => {
      const { client } = fakeClient({
        data: { id: 3, name: '타코야끼 달인', description: null },
        error: null,
      });

      const result = await new CustomerRepository(
        client,
      ).findFoodTruckByShareSlug('a1b2c3d4e5');

      expect(result?.description).toBeNull();
    });

    it('없으면 null', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new CustomerRepository(client).findFoodTruckByShareSlug('none'),
      ).resolves.toBeNull();
    });

    it('DB 오류는 500', async () => {
      await expectHidden500(
        (repo) => repo.findFoodTruckByShareSlug('a1b2c3d4e5'),
        'food_trucks',
      );
    });
  });

  describe('findTodaySession', () => {
    it('트럭·날짜로 세션을 읽고 numeric 문자열 좌표를 number 로 바꾼다', async () => {
      const { client, calls } = fakeClient({
        data: {
          id: '7',
          status: 'open',
          location_label: '행복아파트 정문 앞',
          latitude: '37.1234567',
          longitude: '127.1234567',
          open_time: '16:00:00',
          close_time: null,
        },
        error: null,
      });

      const result = await new CustomerRepository(client).findTodaySession(
        3,
        '2026-12-09',
      );

      expect(result).toEqual({
        id: 7,
        status: 'open',
        locationLabel: '행복아파트 정문 앞',
        latitude: 37.1234567,
        longitude: 127.1234567,
        openTime: '16:00:00',
        closeTime: null,
      });
      expect(calls).toEqual([
        { method: 'from', args: ['store_sessions'] },
        { method: 'select', args: [DETAIL_SESSION_COLUMNS] },
        { method: 'eq', args: ['food_truck_id', 3] },
        { method: 'eq', args: ['session_date', '2026-12-09'] },
        { method: 'maybeSingle', args: [] },
      ]);
    });

    it('좌표가 없으면 null 로 둔다', async () => {
      const { client } = fakeClient({
        data: {
          id: 7,
          status: 'preparing',
          location_label: null,
          latitude: null,
          longitude: null,
          open_time: null,
          close_time: null,
        },
        error: null,
      });

      const result = await new CustomerRepository(client).findTodaySession(
        3,
        '2026-12-09',
      );

      expect(result).toMatchObject({
        status: 'preparing',
        latitude: null,
        longitude: null,
      });
    });

    it('없으면 null', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new CustomerRepository(client).findTodaySession(3, '2026-12-09'),
      ).resolves.toBeNull();
    });

    it('DB 오류는 500', async () => {
      await expectHidden500(
        (repo) => repo.findTodaySession(3, '2026-12-09'),
        'store_sessions',
      );
    });
  });

  describe('findActiveMenus', () => {
    it('트럭의 판매 중 메뉴를 필요한 컬럼만 id 순으로 읽는다', async () => {
      const { client, calls } = fakeClient({
        data: [
          { id: '1', name: '타코야끼 8알', price: '5000', sold_out_date: null },
          {
            id: 2,
            name: '타코야끼 12알',
            price: 7000,
            sold_out_date: '2026-12-09',
          },
        ],
        error: null,
      });

      const result = await new CustomerRepository(client).findActiveMenus(3);

      expect(result).toEqual([
        { id: 1, name: '타코야끼 8알', price: 5000, soldOutDate: null },
        {
          id: 2,
          name: '타코야끼 12알',
          price: 7000,
          soldOutDate: '2026-12-09',
        },
      ]);
      expect(calls).toEqual([
        { method: 'from', args: ['menus'] },
        { method: 'select', args: [DETAIL_MENU_COLUMNS] },
        { method: 'eq', args: ['food_truck_id', 3] },
        { method: 'eq', args: ['is_active', true] },
        { method: 'order', args: ['id', { ascending: true }] },
      ]);
    });

    it('데이터가 null 이면 빈 배열', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new CustomerRepository(client).findActiveMenus(3),
      ).resolves.toEqual([]);
    });

    it('DB 오류는 500', async () => {
      await expectHidden500((repo) => repo.findActiveMenus(3), 'menus');
    });
  });

  describe('findSessionMenus', () => {
    it('세션 스냅샷을 id 순으로 읽고 menu_id null 을 그대로 둔다', async () => {
      const { client, calls } = fakeClient({
        data: [
          { id: '10', menu_id: '1', name: '타코야끼 8알', price: '5000' },
          { id: 11, menu_id: null, name: '지운 메뉴', price: 3000 },
        ],
        error: null,
      });

      const result = await new CustomerRepository(client).findSessionMenus(7);

      expect(result).toEqual([
        { id: 10, menuId: 1, name: '타코야끼 8알', price: 5000 },
        { id: 11, menuId: null, name: '지운 메뉴', price: 3000 },
      ]);
      expect(calls).toEqual([
        { method: 'from', args: ['session_menus'] },
        { method: 'select', args: [DETAIL_SESSION_MENU_COLUMNS] },
        { method: 'eq', args: ['session_id', 7] },
        { method: 'order', args: ['id', { ascending: true }] },
      ]);
    });

    it('DB 오류는 500', async () => {
      await expectHidden500(
        (repo) => repo.findSessionMenus(7),
        'session_menus',
      );
    });
  });

  describe('findMenuSoldOutDates', () => {
    it('트럭의 메뉴 중 id 목록의 품절 날짜를 한 번에(in) 읽는다', async () => {
      const { client, calls } = fakeClient({
        data: [
          { id: '1', sold_out_date: '2026-12-09' },
          { id: 2, sold_out_date: null },
        ],
        error: null,
      });

      const result = await new CustomerRepository(client).findMenuSoldOutDates(
        3,
        [1, 2],
      );

      expect(result).toEqual([
        { id: 1, soldOutDate: '2026-12-09' },
        { id: 2, soldOutDate: null },
      ]);
      expect(calls).toEqual([
        { method: 'from', args: ['menus'] },
        { method: 'select', args: [MENU_SOLD_OUT_COLUMNS] },
        { method: 'eq', args: ['food_truck_id', 3] },
        { method: 'in', args: ['id', [1, 2]] },
      ]);
    });

    it('id 목록이 비면 조회하지 않고 빈 배열', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await expect(
        new CustomerRepository(client).findMenuSoldOutDates(3, []),
      ).resolves.toEqual([]);
      expect(calls).toEqual([]);
    });

    it('DB 오류는 500', async () => {
      await expectHidden500(
        (repo) => repo.findMenuSoldOutDates(3, [1]),
        'menus',
      );
    });
  });
});
