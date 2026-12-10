import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MockInstance } from 'vitest';
import {
  LocationsRepository,
  type LocationRow,
} from './locations.repository.js';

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
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row: LocationRow = {
  id: 1,
  food_truck_id: 3,
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  is_favorite: false,
  created_at: '2026-12-09T00:00:00.000Z',
};

const input = {
  foodTruckId: 3,
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
};

describe('LocationsRepository', () => {
  let logError: MockInstance<Logger['error']>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('findByFoodTruck 은 트럭의 장소를 id 오름차순으로 조회해 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({ data: [row], error: null });

    const locations = await new LocationsRepository(client).findByFoodTruck(3);

    expect(locations).toEqual([
      {
        id: 1,
        foodTruckId: 3,
        name: '행복아파트 정문',
        address: '행복아파트 정문 앞',
        latitude: 37.1234567,
        longitude: 127.1234567,
        isFavorite: false,
        createdAt: new Date('2026-12-09T00:00:00.000Z'),
      },
    ]);
    expect(calls).toContainEqual({ method: 'from', args: ['locations'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({
      method: 'order',
      args: ['id', { ascending: true }],
    });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('findByFoodTruck 은 결과가 %s 이면 빈 배열', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new LocationsRepository(client).findByFoodTruck(3),
    ).resolves.toEqual([]);
  });

  it('numeric 좌표가 문자열로 와도 숫자로 바꾼다', async () => {
    const { client } = fakeClient({
      data: [{ ...row, latitude: '37.1234567', longitude: '127.1234567' }],
      error: null,
    });

    const [location] = await new LocationsRepository(client).findByFoodTruck(3);

    expect(location.latitude).toBe(37.1234567);
    expect(location.longitude).toBe(127.1234567);
  });

  it.each<[string, unknown]>([
    ['없으면(마이그레이션 전)', undefined],
    ['null 이면', null],
  ])('is_favorite 가 %s false 로 본다', async (_label, isFavorite) => {
    const { client } = fakeClient({
      data: [{ ...row, is_favorite: isFavorite }],
      error: null,
    });

    const [location] = await new LocationsRepository(client).findByFoodTruck(3);

    expect(location.isFavorite).toBe(false);
  });

  it('create 는 snake_case 로 넣고 저장된 행을 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: { ...row, latitude: '37.1234567', longitude: '127.1234567' },
      error: null,
    });

    const location = await new LocationsRepository(client).create(input);

    expect(location).toMatchObject({
      id: 1,
      foodTruckId: 3,
      latitude: 37.1234567,
      longitude: 127.1234567,
    });
    expect(calls).toContainEqual({ method: 'from', args: ['locations'] });
    expect(calls).toContainEqual({
      method: 'insert',
      args: [
        {
          food_truck_id: 3,
          name: '행복아파트 정문',
          address: '행복아파트 정문 앞',
          latitude: 37.1234567,
          longitude: 127.1234567,
        },
      ],
    });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    expect(calls.some((c) => c.method === 'single')).toBe(true);
  });

  it('findInFoodTruck 은 id 와 food_truck_id 로 하나를 조회해 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({
      data: { ...row, latitude: '37.1234567', longitude: '127.1234567' },
      error: null,
    });

    const location = await new LocationsRepository(client).findInFoodTruck(
      3,
      1,
    );

    expect(location).toMatchObject({
      id: 1,
      foodTruckId: 3,
      latitude: 37.1234567,
      longitude: 127.1234567,
    });
    expect(calls).toContainEqual({ method: 'from', args: ['locations'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });

  it('findInFoodTruck 은 행이 없으면(없거나 다른 트럭의 장소) null', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(
      new LocationsRepository(client).findInFoodTruck(3, 1),
    ).resolves.toBeNull();
  });

  it('deleteInFoodTruck 은 id 와 food_truck_id 로 지우고 지운 행이 있으면 true', async () => {
    const { client, calls } = fakeClient({ data: [{ id: 5 }], error: null });

    await expect(
      new LocationsRepository(client).deleteInFoodTruck(3, 5),
    ).resolves.toBe(true);
    expect(calls.map((c) => c.method)).toEqual([
      'from',
      'delete',
      'eq',
      'eq',
      'select',
    ]);
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 5] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({ method: 'select', args: ['id'] });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('deleteInFoodTruck 은 지운 행이 %s 이면 false', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new LocationsRepository(client).deleteInFoodTruck(3, 5),
    ).resolves.toBe(false);
  });

  it.each([true, false])(
    'setFavorite 는 id 와 food_truck_id 로 is_favorite=%s 를 고치고 바뀐 행을 돌려준다',
    async (isFavorite) => {
      const { client, calls } = fakeClient({
        data: [{ ...row, id: 5, is_favorite: isFavorite }],
        error: null,
      });

      const location = await new LocationsRepository(client).setFavorite(
        3,
        5,
        isFavorite,
      );

      expect(location).toMatchObject({ id: 5, foodTruckId: 3, isFavorite });
      expect(calls.map((c) => c.method)).toEqual([
        'from',
        'update',
        'eq',
        'eq',
        'select',
      ]);
      expect(calls).toContainEqual({ method: 'from', args: ['locations'] });
      expect(calls).toContainEqual({
        method: 'update',
        args: [{ is_favorite: isFavorite }],
      });
      expect(calls).toContainEqual({ method: 'eq', args: ['id', 5] });
      expect(calls).toContainEqual({
        method: 'eq',
        args: ['food_truck_id', 3],
      });
      expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    },
  );

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('setFavorite 는 바뀐 행이 %s 이면 null', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new LocationsRepository(client).setFavorite(3, 5, true),
    ).resolves.toBeNull();
  });

  it.each<[string, (repo: LocationsRepository) => Promise<unknown>]>([
    ['findByFoodTruck', (repo) => repo.findByFoodTruck(3)],
    ['create', (repo) => repo.create(input)],
    ['deleteInFoodTruck', (repo) => repo.deleteInFoodTruck(3, 5)],
    ['findInFoodTruck', (repo) => repo.findInFoodTruck(3, 1)],
    ['setFavorite', (repo) => repo.setFavorite(3, 5, true)],
  ])(
    '%s 는 Supabase 오류를 원문 없이 InternalServerErrorException 으로 바꾸고 로그에 남긴다',
    async (_name, run) => {
      const secret = 'relation "locations" does not exist (secret detail)';
      const { client } = fakeClient({
        data: null,
        error: { message: secret, code: '42P01' },
      });

      const error = await run(new LocationsRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as Error).message).not.toContain('secret detail');
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
      expect(logError).toHaveBeenCalledWith(
        expect.stringMatching(/^locations\.\w+ 실패: code=42P01/),
      );
    },
  );
});
