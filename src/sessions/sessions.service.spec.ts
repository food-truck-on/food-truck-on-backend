import {
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Menu } from '../menus/menu.model.js';
import type { MenusRepository } from '../menus/menus.repository.js';
import type { SessionMenu, StoreSession } from './session.model.js';
import {
  SessionAlreadyExistsError,
  type SessionsRepository,
} from './sessions.repository.js';
import { SessionsService } from './sessions.service.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const now = new Date('2026-12-08T15:30:00.000Z');
const today = '2026-12-09';

function session(overrides: Partial<StoreSession> = {}): StoreSession {
  return {
    id: 10,
    foodTruckId: 3,
    sessionDate: today,
    status: 'preparing',
    locationId: null,
    locationLabel: null,
    latitude: null,
    longitude: null,
    openTime: null,
    closeTime: null,
    openedAt: null,
    closedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function menu(id: number, name: string): Menu {
  return {
    id,
    foodTruckId: 3,
    name,
    price: 5000,
    soldOutDate: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function snapshot(id: number, name: string): SessionMenu {
  return {
    id,
    sessionId: 10,
    menuId: null,
    name,
    price: 5000,
    createdAt: new Date(),
  };
}

function setup(
  options: {
    forbidden?: boolean;
    found?: (StoreSession | null)[];
    createError?: Error;
    activeMenus?: Menu[];
    snapshots?: SessionMenu[];
  } = {},
) {
  const assertOwned = vi.fn(async () => {
    if (options.forbidden) {
      throw new ForbiddenException();
    }
    return {};
  });
  const found = [...(options.found ?? [null])];
  const findByFoodTruckAndDate = vi.fn(async () =>
    found.length > 1 ? (found.shift() ?? null) : (found[0] ?? null),
  );
  const create = vi.fn(async () => {
    if (options.createError) {
      throw options.createError;
    }
    return session();
  });
  const listSessionMenus = vi.fn(async () => options.snapshots ?? []);
  const findActiveByFoodTruck = vi.fn(async () => options.activeMenus ?? []);
  const service = new SessionsService(
    { assertOwned } as unknown as FoodTruckOwnershipService,
    {
      findByFoodTruckAndDate,
      create,
      listSessionMenus,
    } as unknown as SessionsRepository,
    { findActiveByFoodTruck } as unknown as MenusRepository,
  );
  return {
    service,
    assertOwned,
    findByFoodTruckAndDate,
    create,
    listSessionMenus,
    findActiveByFoodTruck,
  };
}

describe('SessionsService.getToday', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('오늘 세션이 없으면 preparing 으로 만들고 판매 중 메뉴를 담는다', async () => {
    const { service, assertOwned, findByFoodTruckAndDate, create } = setup({
      activeMenus: [menu(1, '타코야끼 8알'), menu(3, '치즈 타코야끼')],
    });

    const view = await service.getToday(3, 7, now);

    expect(view).toEqual({
      id: 10,
      date: today,
      status: 'preparing',
      locationLabel: null,
      menuCount: 2,
      menus: [
        { id: 1, name: '타코야끼 8알' },
        { id: 3, name: '치즈 타코야끼' },
      ],
    });
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(findByFoodTruckAndDate).toHaveBeenCalledWith(3, today);
    expect(create).toHaveBeenCalledWith({ foodTruckId: 3, sessionDate: today });
  });

  it('오늘 세션이 있으면 만들지 않고 그 세션을 돌려준다', async () => {
    const { service, create } = setup({
      found: [session({ id: 42, locationLabel: '행복아파트 정문 앞' })],
    });

    const view = await service.getToday(3, 7, now);

    expect(view).toMatchObject({
      id: 42,
      locationLabel: '행복아파트 정문 앞',
      menuCount: 0,
      menus: [],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('"오늘"은 KST 날짜다 (UTC 15:00 이 지나면 다음 날)', async () => {
    const { service, findByFoodTruckAndDate } = setup({ found: [session()] });

    await service.getToday(3, 7, new Date('2026-12-09T14:59:59.999Z'));
    await service.getToday(3, 7, new Date('2026-12-09T15:00:00.000Z'));

    expect(findByFoodTruckAndDate.mock.calls).toEqual([
      [3, '2026-12-09'],
      [3, '2026-12-10'],
    ]);
  });

  it('동시 생성 경쟁(SessionAlreadyExistsError)이면 다시 조회해 먼저 만든 세션을 돌려준다', async () => {
    const { service, findByFoodTruckAndDate } = setup({
      found: [null, session({ id: 77 })],
      createError: new SessionAlreadyExistsError(),
    });

    const view = await service.getToday(3, 7, now);

    expect(view.id).toBe(77);
    expect(findByFoodTruckAndDate).toHaveBeenCalledTimes(2);
  });

  it('경쟁 뒤 다시 조회해도 없으면 원인을 로그에 남기고 500', async () => {
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { service } = setup({
      found: [null, null],
      createError: new SessionAlreadyExistsError(),
    });

    await expect(service.getToday(3, 7, now)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(logError).toHaveBeenCalled();
  });

  it('생성 중 다른 오류(500)는 다시 조회하지 않고 그대로 전파한다', async () => {
    const { service, findByFoodTruckAndDate } = setup({
      createError: new InternalServerErrorException(),
    });

    await expect(service.getToday(3, 7, now)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(findByFoodTruckAndDate).toHaveBeenCalledTimes(1);
  });

  it.each<['open' | 'closed']>([['open'], ['closed']])(
    '%s 세션이면 판매 중 메뉴 대신 세션 메뉴 스냅샷(id = 세션 메뉴 id)을 담는다',
    async (status) => {
      const { service, listSessionMenus, findActiveByFoodTruck } = setup({
        found: [session({ status })],
        activeMenus: [menu(1, '지금 메뉴')],
        snapshots: [snapshot(21, '타코야끼 8알'), snapshot(22, '지운 메뉴')],
      });

      const view = await service.getToday(3, 7, now);

      expect(view).toMatchObject({
        status,
        menuCount: 2,
        menus: [
          { id: 21, name: '타코야끼 8알' },
          { id: 22, name: '지운 메뉴' },
        ],
      });
      expect(listSessionMenus).toHaveBeenCalledWith(10);
      expect(findActiveByFoodTruck).not.toHaveBeenCalled();
    },
  );

  it('preparing 세션이면 스냅샷은 읽지 않고 트럭의 판매 중 메뉴를 읽는다', async () => {
    const { service, listSessionMenus, findActiveByFoodTruck } = setup({
      found: [session()],
    });

    await service.getToday(3, 7, now);

    expect(findActiveByFoodTruck).toHaveBeenCalledWith(3);
    expect(listSessionMenus).not.toHaveBeenCalled();
  });

  it('응답 메뉴에는 id·name 만 담는다', async () => {
    const { service } = setup({ activeMenus: [menu(1, '타코야끼 8알')] });

    const view = await service.getToday(3, 7, now);

    expect(Object.keys(view.menus[0]).sort()).toEqual(['id', 'name']);
  });

  it('소유자 확인에 실패하면(403) 세션을 조회·생성하지 않는다', async () => {
    const { service, findByFoodTruckAndDate, create } = setup({
      forbidden: true,
    });

    await expect(service.getToday(3, 7, now)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(findByFoodTruckAndDate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('트럭이 없으면(404) 그대로 전파한다', async () => {
    const { service, assertOwned, create } = setup();
    assertOwned.mockRejectedValueOnce(new NotFoundException());

    await expect(service.getToday(3, 7, now)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});
