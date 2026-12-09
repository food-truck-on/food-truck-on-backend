import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MenusRepository, type MenuRow } from './menus.repository.js';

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
    'is',
    'in',
    'order',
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

const row: MenuRow = {
  id: 1,
  food_truck_id: 3,
  name: '타코야끼 8알',
  price: 5000,
  sold_out_date: null,
  is_active: true,
  created_at: '2026-12-09T00:00:00.000Z',
  updated_at: '2026-12-09T01:00:00.000Z',
};

const patch = {
  name: '타코야끼 8알',
  price: 5500,
  soldOutDate: '2026-12-09',
};

describe('MenusRepository', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('findByFoodTruck 은 트럭의 메뉴를 id 오름차순으로 조회해 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({
      data: [row, { ...row, id: 2, sold_out_date: '2026-12-08' }],
      error: null,
    });

    const menus = await new MenusRepository(client).findByFoodTruck(3);

    expect(menus).toEqual([
      {
        id: 1,
        foodTruckId: 3,
        name: '타코야끼 8알',
        price: 5000,
        soldOutDate: null,
        isActive: true,
        createdAt: new Date('2026-12-09T00:00:00.000Z'),
        updatedAt: new Date('2026-12-09T01:00:00.000Z'),
      },
      expect.objectContaining({ id: 2, soldOutDate: '2026-12-08' }),
    ]);
    expect(calls).toContainEqual({ method: 'from', args: ['menus'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({
      method: 'order',
      args: ['id', { ascending: true }],
    });
    expect(
      calls.some((c) => c.method === 'eq' && c.args[0] === 'is_active'),
    ).toBe(false);
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('findByFoodTruck 은 결과가 %s 이면 빈 배열', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new MenusRepository(client).findByFoodTruck(3),
    ).resolves.toEqual([]);
  });

  it('findActiveByFoodTruck 은 트럭의 판매 중 메뉴만 id 오름차순으로 조회한다', async () => {
    const { client, calls } = fakeClient({
      data: [row, { ...row, id: 2 }],
      error: null,
    });

    const menus = await new MenusRepository(client).findActiveByFoodTruck(3);

    expect(menus.map((menu) => menu.id)).toEqual([1, 2]);
    expect(menus[0]).toEqual(
      expect.objectContaining({ foodTruckId: 3, isActive: true }),
    );
    expect(calls).toContainEqual({ method: 'from', args: ['menus'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({ method: 'eq', args: ['is_active', true] });
    expect(calls).toContainEqual({
      method: 'order',
      args: ['id', { ascending: true }],
    });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])(
    'findActiveByFoodTruck 은 결과가 %s 이면 빈 배열',
    async (_label, data) => {
      const { client } = fakeClient({ data, error: null });

      await expect(
        new MenusRepository(client).findActiveByFoodTruck(3),
      ).resolves.toEqual([]);
    },
  );

  it('create 는 트럭 id·이름·가격만 snake_case 로 넣고 저장된 행을 돌려준다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const menu = await new MenusRepository(client).create({
      foodTruckId: 3,
      name: '타코야끼 8알',
      price: 5000,
    });

    expect(menu).toMatchObject({ id: 1, foodTruckId: 3, isActive: true });
    expect(calls).toContainEqual({
      method: 'insert',
      args: [{ food_truck_id: 3, name: '타코야끼 8알', price: 5000 }],
    });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
    expect(calls.some((c) => c.method === 'single')).toBe(true);
  });

  it('updateInFoodTruck 은 id 와 food_truck_id 조건으로 고치고 고친 메뉴를 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: [{ ...row, price: 5500, sold_out_date: '2026-12-09' }],
      error: null,
    });

    const menu = await new MenusRepository(client).updateInFoodTruck(
      3,
      1,
      patch,
    );

    expect(menu).toMatchObject({
      id: 1,
      price: 5500,
      soldOutDate: '2026-12-09',
    });
    expect(calls.map((c) => c.method)).toEqual([
      'from',
      'update',
      'eq',
      'eq',
      'select',
    ]);
    expect(calls).toContainEqual({
      method: 'update',
      args: [
        { name: '타코야끼 8알', price: 5500, sold_out_date: '2026-12-09' },
      ],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
    expect(calls).toContainEqual({ method: 'eq', args: ['food_truck_id', 3] });
    expect(calls).toContainEqual({ method: 'select', args: ['*'] });
  });

  it.each<[boolean]>([[true], [false]])(
    'updateInFoodTruck 은 isActive 가 %s 로 오면 is_active 도 고친다',
    async (isActive) => {
      const { client, calls } = fakeClient({ data: [row], error: null });

      await new MenusRepository(client).updateInFoodTruck(3, 1, {
        ...patch,
        soldOutDate: null,
        isActive,
      });

      expect(calls).toContainEqual({
        method: 'update',
        args: [
          {
            name: '타코야끼 8알',
            price: 5500,
            sold_out_date: null,
            is_active: isActive,
          },
        ],
      });
    },
  );

  it('updateInFoodTruck 은 isActive 가 없으면 is_active 를 넣지 않는다', async () => {
    const { client, calls } = fakeClient({ data: [row], error: null });

    await new MenusRepository(client).updateInFoodTruck(3, 1, {
      ...patch,
      isActive: undefined,
    });

    const update = calls.find((c) => c.method === 'update');
    expect(Object.keys(update?.args[0] as object).sort()).toEqual([
      'name',
      'price',
      'sold_out_date',
    ]);
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('updateInFoodTruck 은 고친 행이 %s 이면 null', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new MenusRepository(client).updateInFoodTruck(3, 1, patch),
    ).resolves.toBeNull();
  });

  it('findInFoodTruck 은 id 와 food_truck_id 조건으로 메뉴 하나를 조회한다', async () => {
    const { client, calls } = fakeClient({
      data: [{ ...row, sold_out_date: '2026-12-09' }],
      error: null,
    });

    const menu = await new MenusRepository(client).findInFoodTruck(3, 1);

    expect(menu).toMatchObject({
      id: 1,
      foodTruckId: 3,
      soldOutDate: '2026-12-09',
    });
    expect(calls).toEqual([
      { method: 'from', args: ['menus'] },
      { method: 'select', args: ['*'] },
      { method: 'eq', args: ['id', 1] },
      { method: 'eq', args: ['food_truck_id', 3] },
    ]);
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('findInFoodTruck 은 결과가 %s 이면 null', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new MenusRepository(client).findInFoodTruck(3, 1),
    ).resolves.toBeNull();
  });

  it('toggleSoldOut 은 expected 가 null 이면 sold_out_date IS NULL 조건으로 갱신한다', async () => {
    const { client, calls } = fakeClient({
      data: [{ ...row, sold_out_date: '2026-12-09' }],
      error: null,
    });

    const menu = await new MenusRepository(client).toggleSoldOut(
      3,
      1,
      null,
      '2026-12-09',
    );

    expect(menu).toMatchObject({ id: 1, soldOutDate: '2026-12-09' });
    expect(calls).toEqual([
      { method: 'from', args: ['menus'] },
      { method: 'update', args: [{ sold_out_date: '2026-12-09' }] },
      { method: 'eq', args: ['id', 1] },
      { method: 'eq', args: ['food_truck_id', 3] },
      { method: 'is', args: ['sold_out_date', null] },
      { method: 'select', args: ['*'] },
    ]);
  });

  it('toggleSoldOut 은 expected 가 날짜면 sold_out_date = expected 조건으로 갱신한다', async () => {
    const { client, calls } = fakeClient({ data: [row], error: null });

    const menu = await new MenusRepository(client).toggleSoldOut(
      3,
      1,
      '2026-12-09',
      null,
    );

    expect(menu).toMatchObject({ id: 1, soldOutDate: null });
    expect(calls).toEqual([
      { method: 'from', args: ['menus'] },
      { method: 'update', args: [{ sold_out_date: null }] },
      { method: 'eq', args: ['id', 1] },
      { method: 'eq', args: ['food_truck_id', 3] },
      { method: 'eq', args: ['sold_out_date', '2026-12-09'] },
      { method: 'select', args: ['*'] },
    ]);
    expect(calls.some((c) => c.method === 'is')).toBe(false);
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])(
    'toggleSoldOut 은 바뀐 행이 %s 이면(조건 불일치) null',
    async (_label, data) => {
      const { client } = fakeClient({ data, error: null });

      await expect(
        new MenusRepository(client).toggleSoldOut(3, 1, null, '2026-12-09'),
      ).resolves.toBeNull();
    },
  );

  it('activateInFoodTruck 은 트럭 조건·id 목록으로 is_active 만 true 로 바꾸고 id 오름차순으로 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: [
        { ...row, id: 4, is_active: true },
        { ...row, id: 2, is_active: true },
      ],
      error: null,
    });

    const menus = await new MenusRepository(client).activateInFoodTruck(
      3,
      [4, 2],
    );

    expect(menus.map((m) => m.id)).toEqual([2, 4]);
    expect(calls).toEqual([
      { method: 'from', args: ['menus'] },
      { method: 'update', args: [{ is_active: true }] },
      { method: 'eq', args: ['food_truck_id', 3] },
      { method: 'in', args: ['id', [4, 2]] },
      { method: 'select', args: ['*'] },
    ]);
  });

  it('activateInFoodTruck 은 id 목록이 비면 조회하지 않고 빈 배열', async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await expect(
      new MenusRepository(client).activateInFoodTruck(3, []),
    ).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });

  it('activateInFoodTruck 은 갱신된 행이 null 이면 빈 배열', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(
      new MenusRepository(client).activateInFoodTruck(3, [1]),
    ).resolves.toEqual([]);
  });

  it('deleteInFoodTruck 은 id 와 food_truck_id 로 지우고 지운 행이 있으면 true', async () => {
    const { client, calls } = fakeClient({ data: [{ id: 5 }], error: null });

    await expect(
      new MenusRepository(client).deleteInFoodTruck(3, 5),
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
      new MenusRepository(client).deleteInFoodTruck(3, 5),
    ).resolves.toBe(false);
  });

  it.each<[string, (repo: MenusRepository) => Promise<unknown>]>([
    ['findByFoodTruck', (repo) => repo.findByFoodTruck(3)],
    ['findActiveByFoodTruck', (repo) => repo.findActiveByFoodTruck(3)],
    [
      'create',
      (repo) => repo.create({ foodTruckId: 3, name: '메뉴', price: 1000 }),
    ],
    ['updateInFoodTruck', (repo) => repo.updateInFoodTruck(3, 1, patch)],
    ['deleteInFoodTruck', (repo) => repo.deleteInFoodTruck(3, 5)],
    ['activateInFoodTruck', (repo) => repo.activateInFoodTruck(3, [1, 2])],
    ['findInFoodTruck', (repo) => repo.findInFoodTruck(3, 1)],
    [
      'toggleSoldOut',
      (repo) => repo.toggleSoldOut(3, 1, '2026-12-08', '2026-12-09'),
    ],
  ])(
    '%s 는 Supabase 오류를 원문 없이 InternalServerErrorException 으로 바꾸고 로그에 남긴다',
    async (_name, run) => {
      const secret = 'relation "menus" does not exist (secret detail)';
      const { client } = fakeClient({
        data: null,
        error: { message: secret, code: '42P01' },
      });

      const error = await run(new MenusRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as Error).message).not.toContain('secret detail');
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
      expect(logError).toHaveBeenCalledWith(
        expect.stringMatching(/^menus\.\w+ 실패: code=42P01/),
      );
    },
  );
});
