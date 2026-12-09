import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MockInstance } from 'vitest';
import {
  CustomerRepository,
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
});
