import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { FoodTruck } from '../food-trucks/food-truck.model.js';
import type { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { FoodTrucksRepository } from '../food-trucks/food-trucks.repository.js';
import type { Location } from '../locations/location.model.js';
import type { LocationsRepository } from '../locations/locations.repository.js';
import { LOCATION_NOT_FOUND_MESSAGE } from '../locations/locations.service.js';
import type { Menu } from '../menus/menu.model.js';
import type { MenusRepository } from '../menus/menus.repository.js';
import type { TruckOpenedNotice } from '../notifications/notification.model.js';
import type { OpenNotificationService } from '../notifications/open-notification.service.js';
import type {
  SessionLocationPatch,
  SessionMenu,
  StoreSession,
} from './session.model.js';
import type { SessionOwnershipService } from './session-ownership.service.js';
import {
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
  SessionOpenRejectedError,
  type SessionsRepository,
} from './sessions.repository.js';
import { SESSION_NOT_FOUND_MESSAGE } from './session-ownership.service.js';
import {
  SESSION_ALREADY_CLOSED_MESSAGE,
  SESSION_CLOSED_MESSAGE,
  SESSION_LOCATION_REQUIRED_MESSAGE,
  SESSION_MENU_REQUIRED_MESSAGE,
  SESSION_NOT_OPENED_MESSAGE,
  SESSION_NOT_PREPARING_MESSAGE,
  SESSION_NOT_TODAY_MESSAGE,
  SessionsService,
} from './sessions.service.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const now = new Date('2026-12-08T15:30:00.000Z');
const today = '2026-12-09';

const config = new ConfigService({
  OAUTH_REDIRECT_URI: 'https://front.example.com/login/callback',
}) as ConfigService<EnvironmentVariables, true>;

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
    {} as SessionOwnershipService,
    {} as LocationsRepository,
    {} as FoodTrucksRepository,
    config,
    {} as OpenNotificationService,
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
      openTime: null,
      closeTime: null,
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

  it('세션에 저장한 영업 시간을 HH:mm 으로 돌려준다', async () => {
    const { service } = setup({
      found: [session({ openTime: '11:00:00', closeTime: '20:30:00' })],
    });

    const view = await service.getToday(3, 7, now);

    expect(view).toMatchObject({ openTime: '11:00', closeTime: '20:30' });
  });

  it('영업 시간을 정하지 않았으면 openTime·closeTime 은 null 이다', async () => {
    const { service } = setup({
      found: [session({ openTime: null, closeTime: null })],
    });

    const view = await service.getToday(3, 7, now);

    expect(view).toMatchObject({ openTime: null, closeTime: null });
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

function location(overrides: Partial<Location> = {}): Location {
  return {
    id: 4,
    foodTruckId: 3,
    name: '행복아파트 정문',
    address: '행복아파트 정문 앞',
    latitude: 37.1,
    longitude: 127.1,
    isFavorite: false,
    createdAt: new Date(),
    ...overrides,
  };
}

const patch: SessionLocationPatch = {
  locationId: 4,
  locationLabel: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  openTime: '11:00',
  closeTime: '20:00',
};

function setupLocation(
  options: {
    owned?: StoreSession | Error;
    found?: Location | null;
    updated?: StoreSession | null | Error;
  } = {},
) {
  const assertOwnedSession = vi.fn(async () => {
    const owned = options.owned ?? session();
    if (owned instanceof Error) {
      throw owned;
    }
    return owned;
  });
  const findInFoodTruck = vi.fn(async () =>
    options.found === undefined ? location() : options.found,
  );
  const updateLocation = vi.fn(
    async (_id: number, values: SessionLocationPatch) => {
      const updated = options.updated;
      if (updated instanceof Error) {
        throw updated;
      }
      if (updated !== undefined) {
        return updated;
      }
      return session({
        locationId: values.locationId,
        locationLabel: values.locationLabel,
        latitude: values.latitude,
        longitude: values.longitude,
        openTime: values.openTime ? `${values.openTime}:00` : null,
        closeTime: values.closeTime ? `${values.closeTime}:00` : null,
      });
    },
  );
  const service = new SessionsService(
    {} as FoodTruckOwnershipService,
    { updateLocation } as unknown as SessionsRepository,
    {} as MenusRepository,
    { assertOwnedSession } as unknown as SessionOwnershipService,
    { findInFoodTruck } as unknown as LocationsRepository,
    {} as FoodTrucksRepository,
    config,
    {} as OpenNotificationService,
  );
  return { service, assertOwnedSession, findInFoodTruck, updateLocation };
}

describe('SessionsService.setLocation', () => {
  it('소유자를 확인하고 그 트럭의 장소인지 본 뒤 본문 값으로 갱신해 HH:mm 시간으로 돌려준다', async () => {
    const { service, assertOwnedSession, findInFoodTruck, updateLocation } =
      setupLocation();

    const view = await service.setLocation(10, 7, patch);

    expect(view).toEqual({
      sessionId: 10,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      openTime: '11:00',
      closeTime: '20:00',
    });
    expect(assertOwnedSession).toHaveBeenCalledWith(10, 7);
    expect(findInFoodTruck).toHaveBeenCalledWith(3, 4);
    expect(updateLocation).toHaveBeenCalledWith(10, patch);
  });

  it('좌표·이름은 장소 값이 아니라 본문 값을 저장한다', async () => {
    const { service, updateLocation } = setupLocation({
      found: location({ name: '다른 이름', latitude: 1, longitude: 2 }),
    });

    await service.setLocation(10, 7, patch);

    expect(updateLocation).toHaveBeenCalledWith(
      10,
      expect.objectContaining({
        locationLabel: '행복아파트 정문 앞',
        latitude: 37.1234567,
        longitude: 127.1234567,
      }),
    );
  });

  it('open 세션도 바꿀 수 있다(영업 중 이동)', async () => {
    const { service, updateLocation } = setupLocation({
      owned: session({ status: 'open' }),
    });

    await service.setLocation(10, 7, patch);

    expect(updateLocation).toHaveBeenCalled();
  });

  it('location_id 가 null 이면 장소를 확인하지 않고 null 로 저장한다', async () => {
    const { service, findInFoodTruck, updateLocation } = setupLocation();

    await service.setLocation(10, 7, { ...patch, locationId: null });

    expect(findInFoodTruck).not.toHaveBeenCalled();
    expect(updateLocation).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ locationId: null }),
    );
  });

  it('시간이 undefined 면 그대로 넘겨(기존 값 유지) 저장된 값을 돌려준다', async () => {
    const { service, updateLocation } = setupLocation({
      updated: session({
        locationLabel: '행복아파트 정문 앞',
        latitude: 37.1234567,
        longitude: 127.1234567,
        openTime: '10:30:00',
        closeTime: '01:00:00',
      }),
    });
    const keep: SessionLocationPatch = {
      locationId: null,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
    };

    const view = await service.setLocation(10, 7, keep);

    expect(updateLocation).toHaveBeenCalledWith(10, keep);
    expect(view).toMatchObject({ openTime: '10:30', closeTime: '01:00' });
  });

  it('시간이 null 이면 비워서 null 로 돌려준다', async () => {
    const { service, updateLocation } = setupLocation();

    const view = await service.setLocation(10, 7, {
      ...patch,
      openTime: null,
      closeTime: null,
    });

    expect(updateLocation).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ openTime: null, closeTime: null }),
    );
    expect(view).toMatchObject({ openTime: null, closeTime: null });
  });

  it('closed 세션이면 고정 메시지의 409 이고 장소 확인·갱신을 하지 않는다', async () => {
    const { service, findInFoodTruck, updateLocation } = setupLocation({
      owned: session({ status: 'closed' }),
    });

    const error = await service
      .setLocation(10, 7, patch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(SESSION_CLOSED_MESSAGE);
    expect(findInFoodTruck).not.toHaveBeenCalled();
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('장소가 없거나 다른 트럭의 장소면 고정 메시지의 404 이고 갱신하지 않는다', async () => {
    const { service, updateLocation } = setupLocation({ found: null });

    const error = await service
      .setLocation(10, 7, patch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      LOCATION_NOT_FOUND_MESSAGE,
    );
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('갱신된 행이 없으면(확인 뒤 종료됨) 409', async () => {
    const { service } = setupLocation({ updated: null });

    const error = await service
      .setLocation(10, 7, patch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(SESSION_CLOSED_MESSAGE);
  });

  it('확인 뒤 장소가 지워져 FK 를 위반하면(SessionLocationNotFoundError) 404', async () => {
    const { service } = setupLocation({
      updated: new SessionLocationNotFoundError(),
    });

    const error = await service
      .setLocation(10, 7, patch)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      LOCATION_NOT_FOUND_MESSAGE,
    );
  });

  it('갱신 중 다른 오류(500)는 그대로 전파한다', async () => {
    const { service } = setupLocation({
      updated: new InternalServerErrorException(),
    });

    await expect(service.setLocation(10, 7, patch)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it.each<[string, Error]>([
    ['403', new ForbiddenException()],
    ['404', new NotFoundException()],
  ])(
    '세션 소유자 확인이 %s 이면 장소 확인·갱신을 하지 않는다',
    async (_label, failure) => {
      const { service, findInFoodTruck, updateLocation } = setupLocation({
        owned: failure,
      });

      await expect(service.setLocation(10, 7, patch)).rejects.toBe(failure);
      expect(findInFoodTruck).not.toHaveBeenCalled();
      expect(updateLocation).not.toHaveBeenCalled();
    },
  );
});

const truck: FoodTruck = {
  id: 3,
  ownerId: 7,
  name: '타코야끼 달인',
  description: null,
  shareSlug: 'a1b2c3d4e5',
  createdAt: new Date(),
  updatedAt: new Date(),
};

/** 오픈할 수 있는 세션: 오늘, preparing, 위치 설정됨 */
function ready(overrides: Partial<StoreSession> = {}): StoreSession {
  return session({
    locationLabel: '행복아파트 정문 앞',
    latitude: 37.1234567,
    longitude: 127.1234567,
    ...overrides,
  });
}

function setupOpenClose(
  options: {
    owned?: StoreSession | Error;
    activeMenus?: Menu[];
    foodTruck?: FoodTruck | null;
    opened?: StoreSession | Error;
    closed?: StoreSession | null | Error;
    /** 오픈 알림 가짜 구현. 기본은 바로 끝나는 promise */
    notify?: (notice: TruckOpenedNotice) => Promise<void>;
  } = {},
) {
  const order: string[] = [];
  const assertOwnedSession = vi.fn(async () => {
    order.push('assertOwnedSession');
    const owned = options.owned ?? ready();
    if (owned instanceof Error) {
      throw owned;
    }
    return owned;
  });
  const findActiveByFoodTruck = vi.fn(async () => {
    order.push('findActiveByFoodTruck');
    return options.activeMenus ?? [menu(1, '타코야끼 8알')];
  });
  const findById = vi.fn(async () => {
    order.push('findById');
    return options.foodTruck === undefined ? truck : options.foodTruck;
  });
  const settle = <T>(value: T | Error | undefined, fallback: T): T => {
    if (value instanceof Error) {
      throw value;
    }
    return value === undefined ? fallback : value;
  };
  const openWithSnapshot = vi.fn(async (_id: number, at: Date) => {
    order.push('openWithSnapshot');
    return settle(options.opened, ready({ status: 'open', openedAt: at }));
  });
  const markClosed = vi.fn(async (_id: number, at: Date) => {
    order.push('markClosed');
    return settle(
      options.closed,
      ready({ status: 'closed', openedAt: now, closedAt: at }),
    );
  });
  const notifyOpened = vi.fn((notice: TruckOpenedNotice) => {
    order.push('notifyOpened');
    return options.notify ? options.notify(notice) : Promise.resolve();
  });
  const service = new SessionsService(
    {} as FoodTruckOwnershipService,
    { openWithSnapshot, markClosed } as unknown as SessionsRepository,
    { findActiveByFoodTruck } as unknown as MenusRepository,
    { assertOwnedSession } as unknown as SessionOwnershipService,
    {} as LocationsRepository,
    { findById } as unknown as FoodTrucksRepository,
    config,
    { notifyOpened } as unknown as OpenNotificationService,
  );
  return {
    service,
    order,
    assertOwnedSession,
    findActiveByFoodTruck,
    findById,
    openWithSnapshot,
    markClosed,
    notifyOpened,
  };
}

async function conflictMessage(promise: Promise<unknown>): Promise<string> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).message;
}

describe('SessionsService.open', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('조건을 확인한 뒤 오픈 DB 함수를 한 번 불러 share_url 과 함께 돌려준다', async () => {
    const { service, order, assertOwnedSession, openWithSnapshot } =
      setupOpenClose({
        activeMenus: [menu(1, '타코야끼 8알'), menu(3, '치즈 타코야끼')],
      });

    const view = await service.open(10, 7, now);

    expect(view).toEqual({
      id: 10,
      status: 'open',
      openedAt: now,
      shareUrl: 'https://front.example.com/t/a1b2c3d4e5',
    });
    expect(assertOwnedSession).toHaveBeenCalledWith(10, 7);
    expect(openWithSnapshot).toHaveBeenCalledTimes(1);
    expect(openWithSnapshot).toHaveBeenCalledWith(10, now);
    expect(order).toEqual([
      'assertOwnedSession',
      'findActiveByFoodTruck',
      'findById',
      'openWithSnapshot',
      'notifyOpened',
    ]);
  });

  it('opened_at 이 갱신 행에 없으면 now 를 쓴다', async () => {
    const { service } = setupOpenClose({
      opened: ready({ status: 'open', openedAt: null }),
    });

    await expect(service.open(10, 7, now)).resolves.toMatchObject({
      openedAt: now,
    });
  });

  it.each<[string, StoreSession, string]>([
    ['이미 open', ready({ status: 'open' }), SESSION_NOT_PREPARING_MESSAGE],
    ['이미 closed', ready({ status: 'closed' }), SESSION_NOT_PREPARING_MESSAGE],
    [
      '어제 세션',
      ready({ sessionDate: '2026-12-08' }),
      SESSION_NOT_TODAY_MESSAGE,
    ],
    ['위도 없음', ready({ latitude: null }), SESSION_LOCATION_REQUIRED_MESSAGE],
    [
      '경도 없음',
      ready({ longitude: null }),
      SESSION_LOCATION_REQUIRED_MESSAGE,
    ],
  ])(
    '%s 이면 고정 메시지의 409 이고 DB 함수를 부르지 않는다',
    async (_label, owned, message) => {
      const { service, openWithSnapshot } = setupOpenClose({ owned });

      expect(await conflictMessage(service.open(10, 7, now))).toBe(message);
      expect(openWithSnapshot).not.toHaveBeenCalled();
    },
  );

  it('판매 중 메뉴가 0개면 고정 메시지의 409 이고 DB 함수를 부르지 않는다', async () => {
    const { service, findActiveByFoodTruck, openWithSnapshot } = setupOpenClose(
      { activeMenus: [] },
    );

    expect(await conflictMessage(service.open(10, 7, now))).toBe(
      SESSION_MENU_REQUIRED_MESSAGE,
    );
    expect(findActiveByFoodTruck).toHaveBeenCalledWith(3);
    expect(openWithSnapshot).not.toHaveBeenCalled();
  });

  it('조건은 상태 → 날짜 → 위치 → 메뉴 순으로 본다', async () => {
    const all = setupOpenClose({
      owned: ready({
        status: 'open',
        sessionDate: '2026-12-08',
        latitude: null,
      }),
      activeMenus: [],
    });
    expect(await conflictMessage(all.service.open(10, 7, now))).toBe(
      SESSION_NOT_PREPARING_MESSAGE,
    );

    const dateAndLocation = setupOpenClose({
      owned: ready({ sessionDate: '2026-12-08', latitude: null }),
      activeMenus: [],
    });
    expect(
      await conflictMessage(dateAndLocation.service.open(10, 7, now)),
    ).toBe(SESSION_NOT_TODAY_MESSAGE);
    expect(dateAndLocation.findActiveByFoodTruck).not.toHaveBeenCalled();

    const locationAndMenu = setupOpenClose({
      owned: ready({ latitude: null }),
      activeMenus: [],
    });
    expect(
      await conflictMessage(locationAndMenu.service.open(10, 7, now)),
    ).toBe(SESSION_LOCATION_REQUIRED_MESSAGE);
  });

  it('"오늘"은 KST 다(UTC 로는 전날이어도 KST 날짜와 같으면 오픈)', async () => {
    const { service, openWithSnapshot } = setupOpenClose({
      owned: ready({ sessionDate: '2026-12-09' }),
    });

    await service.open(10, 7, new Date('2026-12-08T15:00:00.000Z'));

    expect(openWithSnapshot).toHaveBeenCalled();
  });

  it.each<[string, 'SESSION_NOT_PREPARING' | 'SESSION_MENU_REQUIRED', string]>([
    [
      '다른 요청이 먼저 오픈',
      'SESSION_NOT_PREPARING',
      SESSION_NOT_PREPARING_MESSAGE,
    ],
    [
      '확인 뒤 메뉴가 판매 중지됨',
      'SESSION_MENU_REQUIRED',
      SESSION_MENU_REQUIRED_MESSAGE,
    ],
  ])(
    'DB 함수가 거절하면(%s) 사전 검사와 같은 메시지의 409',
    async (_label, reason, message) => {
      const { service } = setupOpenClose({
        opened: new SessionOpenRejectedError(reason),
      });

      expect(await conflictMessage(service.open(10, 7, now))).toBe(message);
    },
  );

  it('DB 함수가 세션 없음으로 거절하면(확인 뒤 삭제) 소유 확인과 같은 404', async () => {
    const { service } = setupOpenClose({
      opened: new SessionOpenRejectedError('SESSION_NOT_FOUND'),
    });

    const error = await service.open(10, 7, now).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      SESSION_NOT_FOUND_MESSAGE,
    );
  });

  it('DB 함수 오류(500)는 그대로 전파하고 되돌리기 같은 추가 호출이 없다', async () => {
    const failure = new InternalServerErrorException();
    const { service, order } = setupOpenClose({ opened: failure });

    await expect(service.open(10, 7, now)).rejects.toBe(failure);
    expect(order.at(-1)).toBe('openWithSnapshot');
  });

  it('소유자 확인 뒤 트럭이 없어지면 404 이고 DB 함수를 부르지 않는다', async () => {
    const { service, openWithSnapshot } = setupOpenClose({ foodTruck: null });

    const error = await service.open(10, 7, now).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      SESSION_NOT_FOUND_MESSAGE,
    );
    expect(openWithSnapshot).not.toHaveBeenCalled();
  });

  it.each<[string, Error]>([
    ['403', new ForbiddenException()],
    ['404', new NotFoundException()],
  ])(
    '세션 소유자 확인이 %s 이면 조건 확인·갱신을 하지 않는다',
    async (_label, failure) => {
      const { service, findActiveByFoodTruck, openWithSnapshot } =
        setupOpenClose({ owned: failure });

      await expect(service.open(10, 7, now)).rejects.toBe(failure);
      expect(findActiveByFoodTruck).not.toHaveBeenCalled();
      expect(openWithSnapshot).not.toHaveBeenCalled();
    },
  );

  describe('오픈 알림', () => {
    const expectedView = {
      id: 10,
      status: 'open',
      openedAt: now,
      shareUrl: 'https://front.example.com/t/a1b2c3d4e5',
    };

    it('오픈 성공 뒤 트럭·세션 좌표·위치 이름·share_url 로 알림을 한 번 시작한다', async () => {
      const { service, notifyOpened } = setupOpenClose();

      await service.open(10, 7, now);

      expect(notifyOpened).toHaveBeenCalledTimes(1);
      expect(notifyOpened).toHaveBeenCalledWith({
        foodTruckId: 3,
        foodTruckName: truck.name,
        sessionId: 10,
        latitude: 37.1234567,
        longitude: 127.1234567,
        locationLabel: '행복아파트 정문 앞',
        shareUrl: expectedView.shareUrl,
      });
    });

    it('알림을 기다리지 않는다: 끝나지 않는 promise 여도 open 이 같은 결과로 돌아온다', async () => {
      const { service, notifyOpened } = setupOpenClose({
        notify: () => new Promise<void>(() => undefined),
      });

      await expect(service.open(10, 7, now)).resolves.toEqual(expectedView);
      expect(notifyOpened).toHaveBeenCalledTimes(1);
    });

    it('알림이 거절해도 open 결과는 그대로이고 오류는 로그만 남긴다', async () => {
      const logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service } = setupOpenClose({
        notify: () => Promise.reject(new Error('push down')),
      });

      await expect(service.open(10, 7, now)).resolves.toEqual(expectedView);
      await new Promise((resolve) => setImmediate(resolve));
      expect(logError).toHaveBeenCalledTimes(1);
    });

    it('알림이 동기 예외를 던져도 open 결과는 그대로다', async () => {
      const logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service } = setupOpenClose({
        notify: () => {
          throw new Error('sync failure');
        },
      });

      await expect(service.open(10, 7, now)).resolves.toEqual(expectedView);
      expect(logError).toHaveBeenCalledTimes(1);
    });

    it.each<[string, StoreSession | Error | undefined, StoreSession | Error]>([
      ['사전 검사 409', ready({ status: 'open' }), ready({ status: 'open' })],
      [
        'DB 함수 409',
        undefined,
        new SessionOpenRejectedError('SESSION_NOT_PREPARING'),
      ],
      ['DB 함수 500', undefined, new InternalServerErrorException()],
    ])('%s 이면 알림을 보내지 않는다', async (_label, owned, opened) => {
      const { service, notifyOpened } = setupOpenClose({ owned, opened });

      await expect(service.open(10, 7, now)).rejects.toBeDefined();
      expect(notifyOpened).not.toHaveBeenCalled();
    });
  });
});

describe('SessionsService.close', () => {
  it('open 세션을 조건부로 종료하고 { id, status: closed } 를 돌려준다', async () => {
    const { service, assertOwnedSession, markClosed } = setupOpenClose({
      owned: ready({ status: 'open', openedAt: now }),
    });

    await expect(service.close(10, 7, now)).resolves.toEqual({
      id: 10,
      status: 'closed',
    });
    expect(assertOwnedSession).toHaveBeenCalledWith(10, 7);
    expect(markClosed).toHaveBeenCalledWith(10, now);
  });

  it('지난 날짜의 open 세션도 닫을 수 있다', async () => {
    const { service, markClosed } = setupOpenClose({
      owned: ready({ status: 'open', sessionDate: '2026-12-01' }),
    });

    await service.close(10, 7, now);

    expect(markClosed).toHaveBeenCalled();
  });

  it.each<[string, StoreSession, string]>([
    ['preparing', ready(), SESSION_NOT_OPENED_MESSAGE],
    ['closed', ready({ status: 'closed' }), SESSION_ALREADY_CLOSED_MESSAGE],
  ])(
    '%s 세션이면 고정 메시지의 409 이고 갱신하지 않는다',
    async (_label, owned, message) => {
      const { service, markClosed } = setupOpenClose({ owned });

      expect(await conflictMessage(service.close(10, 7, now))).toBe(message);
      expect(markClosed).not.toHaveBeenCalled();
    },
  );

  it('조건부 갱신이 0행이면(다른 요청이 먼저 종료) 409', async () => {
    const { service } = setupOpenClose({
      owned: ready({ status: 'open' }),
      closed: null,
    });

    expect(await conflictMessage(service.close(10, 7, now))).toBe(
      SESSION_ALREADY_CLOSED_MESSAGE,
    );
  });

  it('갱신 중 DB 오류(500)는 그대로 전파한다', async () => {
    const failure = new InternalServerErrorException();
    const { service } = setupOpenClose({
      owned: ready({ status: 'open' }),
      closed: failure,
    });

    await expect(service.close(10, 7, now)).rejects.toBe(failure);
  });

  it.each<[string, Error]>([
    ['403', new ForbiddenException()],
    ['404', new NotFoundException()],
  ])('세션 소유자 확인이 %s 이면 갱신하지 않는다', async (_label, failure) => {
    const { service, markClosed } = setupOpenClose({ owned: failure });

    await expect(service.close(10, 7, now)).rejects.toBe(failure);
    expect(markClosed).not.toHaveBeenCalled();
  });
});
