import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Menu } from './menu.model.js';
import type { MenusRepository } from './menus.repository.js';
import { MenusService, isSoldOutToday } from './menus.service.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const now = new Date('2026-12-08T15:30:00.000Z');
const today = '2026-12-09';
const yesterday = '2026-12-08';

function menu(overrides: Partial<Menu> = {}): Menu {
  return {
    id: 1,
    foodTruckId: 3,
    name: '타코야끼 8알',
    price: 5000,
    soldOutDate: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(
  options: {
    forbidden?: boolean;
    updated?: Menu | null;
    deleted?: boolean;
    menus?: Menu[];
  } = {},
) {
  const assertOwned = vi.fn(async () => {
    if (options.forbidden) {
      throw new ForbiddenException();
    }
    return {};
  });
  const findByFoodTruck = vi.fn(async () => options.menus ?? [menu()]);
  const create = vi.fn(async () => menu());
  const updateInFoodTruck = vi.fn(async () =>
    options.updated === undefined ? menu() : options.updated,
  );
  const deleteInFoodTruck = vi.fn(async () => options.deleted ?? true);
  const service = new MenusService(
    { assertOwned } as unknown as FoodTruckOwnershipService,
    {
      findByFoodTruck,
      create,
      updateInFoodTruck,
      deleteInFoodTruck,
    } as unknown as MenusRepository,
  );
  return {
    service,
    assertOwned,
    findByFoodTruck,
    create,
    updateInFoodTruck,
    deleteInFoodTruck,
  };
}

describe('isSoldOutToday', () => {
  it.each<[string, string | null, Date, boolean]>([
    ['품절 날짜 없음', null, now, false],
    ['오늘(KST) 품절', today, now, true],
    ['어제 품절', yesterday, now, false],
    [
      'KST 23:59 에 오늘 품절',
      '2026-12-09',
      new Date('2026-12-09T14:59:59.999Z'),
      true,
    ],
    [
      'KST 자정이 지나면 풀림',
      '2026-12-09',
      new Date('2026-12-09T15:00:00.000Z'),
      false,
    ],
  ])('%s → %s', (_label, soldOutDate, at, expected) => {
    expect(isSoldOutToday(menu({ soldOutDate }), at)).toBe(expected);
  });
});

describe('MenusService', () => {
  it('list 는 소유자를 확인한 뒤 비활성 포함 메뉴를 is_sold_out 을 계산해 돌려준다', async () => {
    const { service, assertOwned, findByFoodTruck } = setup({
      menus: [
        menu({ id: 1, soldOutDate: today }),
        menu({ id: 2, soldOutDate: yesterday }),
        menu({ id: 3, isActive: false }),
      ],
    });

    await expect(service.list(3, 7, now)).resolves.toEqual([
      {
        id: 1,
        name: '타코야끼 8알',
        price: 5000,
        isSoldOut: true,
        isActive: true,
      },
      {
        id: 2,
        name: '타코야끼 8알',
        price: 5000,
        isSoldOut: false,
        isActive: true,
      },
      {
        id: 3,
        name: '타코야끼 8알',
        price: 5000,
        isSoldOut: false,
        isActive: false,
      },
    ]);
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(findByFoodTruck).toHaveBeenCalledWith(3);
  });

  it('add 는 소유자를 확인한 뒤 트럭 id 를 붙여 만들고 품절 아님으로 돌려준다', async () => {
    const { service, assertOwned, create } = setup();

    await expect(
      service.add(3, 7, { name: '타코야끼 8알', price: 5000 }, now),
    ).resolves.toEqual({
      id: 1,
      name: '타코야끼 8알',
      price: 5000,
      isSoldOut: false,
      isActive: true,
    });
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(create).toHaveBeenCalledWith({
      foodTruckId: 3,
      name: '타코야끼 8알',
      price: 5000,
    });
  });

  it('update 에서 is_sold_out true 면 sold_out_date 를 오늘(KST)로 고친다', async () => {
    const { service, assertOwned, updateInFoodTruck } = setup({
      updated: menu({ price: 5500, soldOutDate: today }),
    });

    const result = await service.update(
      3,
      7,
      1,
      { name: '타코야끼 8알', price: 5500, isSoldOut: true },
      now,
    );

    expect(result).toMatchObject({ price: 5500, isSoldOut: true });
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(updateInFoodTruck).toHaveBeenCalledWith(3, 1, {
      name: '타코야끼 8알',
      price: 5500,
      soldOutDate: today,
      isActive: undefined,
    });
  });

  it('update 에서 is_sold_out false 면 sold_out_date 를 비우고 is_active 를 넘긴다', async () => {
    const { service, updateInFoodTruck } = setup({
      updated: menu({ isActive: false }),
    });

    const result = await service.update(
      3,
      7,
      1,
      { name: '타코야끼 8알', price: 5000, isSoldOut: false, isActive: false },
      now,
    );

    expect(result).toMatchObject({ isSoldOut: false, isActive: false });
    expect(updateInFoodTruck).toHaveBeenCalledWith(3, 1, {
      name: '타코야끼 8알',
      price: 5000,
      soldOutDate: null,
      isActive: false,
    });
  });

  it('update 는 그 트럭의 메뉴가 아니면(null) 404', async () => {
    const { service } = setup({ updated: null });

    await expect(
      service.update(3, 7, 1, { name: 'a', price: 1, isSoldOut: false }, now),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('remove 는 소유자를 확인한 뒤 그 트럭의 메뉴를 지운다', async () => {
    const { service, assertOwned, deleteInFoodTruck } = setup();

    await expect(service.remove(3, 7, 5)).resolves.toBeUndefined();
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(deleteInFoodTruck).toHaveBeenCalledWith(3, 5);
  });

  it('remove 는 지운 행이 없으면 404', async () => {
    const { service } = setup({ deleted: false });

    await expect(service.remove(3, 7, 5)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('남의 트럭이면 403 을 전파하고 저장소를 건드리지 않는다', async () => {
    const {
      service,
      findByFoodTruck,
      create,
      updateInFoodTruck,
      deleteInFoodTruck,
    } = setup({ forbidden: true });

    await expect(service.list(3, 8)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.add(3, 8, { name: 'a', price: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.update(3, 8, 1, { name: 'a', price: 1, isSoldOut: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(3, 8, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(findByFoodTruck).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(updateInFoodTruck).not.toHaveBeenCalled();
    expect(deleteInFoodTruck).not.toHaveBeenCalled();
  });
});
