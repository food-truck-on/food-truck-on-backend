import {
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { MockInstance } from 'vitest';
import {
  boundingBox,
  EARTH_RADIUS_M,
  type BoundingBox,
} from '../common/geo/distance.js';
import type {
  CustomerFoodTruck,
  CustomerMenu,
  CustomerSessionMenu,
  CustomerTodaySession,
  MenuSoldOutDate,
  NearbySessionCandidate,
} from './customer.model.js';
import type { CustomerRepository } from './customer.repository.js';
import {
  CustomerService,
  NEARBY_MAX_RESULTS,
  SHARE_SLUG_PATTERN,
} from './customer.service.js';
import { FOOD_TRUCK_NOT_FOUND_MESSAGE } from '../food-trucks/food-truck-ownership.service.js';

/** 위도 1m 에 해당하는 도 */
const DEG_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);
const CENTER = { lat: 37.5, lng: 127 };

/** 중심에서 정북으로 `meters` 떨어진 후보 */
function candidate(
  truckId: number,
  meters: number,
  overrides: Partial<NearbySessionCandidate> = {},
): NearbySessionCandidate {
  return {
    foodTruckId: truckId,
    status: 'open',
    locationLabel: `장소 ${truckId}`,
    latitude: CENTER.lat + meters * DEG_PER_M,
    longitude: CENTER.lng,
    openTime: '16:00:00',
    closeTime: '21:30:00',
    foodTruck: {
      id: truckId,
      shareSlug: `slug-${truckId}`,
      name: `트럭 ${truckId}`,
    },
    ...overrides,
  };
}

function setup(candidates: NearbySessionCandidate[]) {
  const findTodayCandidates = vi.fn(
    async (_date: string, _box: BoundingBox) => candidates,
  );
  const service = new CustomerService({
    findTodayCandidates,
  } as unknown as CustomerRepository);
  return { service, findTodayCandidates };
}

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');

describe('CustomerService.findNearby', () => {
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('오늘 KST 날짜와 요청 위치·반경의 경계 상자로 후보를 조회한다', async () => {
    const { service, findTodayCandidates } = setup([]);

    await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(findTodayCandidates).toHaveBeenCalledWith(
      '2026-12-09',
      boundingBox({ latitude: CENTER.lat, longitude: CENTER.lng }, 1000),
    );
  });

  it('KST 자정 직전(UTC 14:59)은 아직 전날이다', async () => {
    const { service, findTodayCandidates } = setup([]);

    await service.findNearby(
      { ...CENTER, radius: 1000 },
      new Date('2026-12-08T14:59:59.999Z'),
    );

    expect(findTodayCandidates.mock.calls[0][0]).toBe('2026-12-08');
  });

  it('반경 밖은 빼고, 정확히 radius 인 점은 넣는다', async () => {
    const { service } = setup([
      candidate(1, 500),
      candidate(2, 1000),
      candidate(3, 1001),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => [t.id, t.distanceM])).toEqual([
      [1, 500],
      [2, 1000],
    ]);
  });

  it('거리 오름차순, 반올림한 거리가 같으면 트럭 id 오름차순', async () => {
    const { service } = setup([
      candidate(9, 300.2),
      candidate(4, 120),
      candidate(7, 299.8),
      candidate(2, 800),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => [t.id, t.distanceM])).toEqual([
      [4, 120],
      [7, 300],
      [9, 300],
      [2, 800],
    ]);
  });

  it('total 은 항목 수, open_count 는 open 인 항목 수', async () => {
    const { service } = setup([
      candidate(1, 100, { status: 'open' }),
      candidate(2, 200, { status: 'preparing' }),
      candidate(3, 300, { status: 'open' }),
      candidate(4, 5000, { status: 'open' }),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.total).toBe(3);
    expect(result.openCount).toBe(2);
  });

  it('항목은 트럭 id·slug·이름, HH:mm 시간, 정수 거리, 좌표만 담는다', async () => {
    const { service } = setup([
      candidate(3, 120.4, { openTime: null, closeTime: '21:30:00' }),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks).toEqual([
      {
        id: 3,
        shareSlug: 'slug-3',
        name: '트럭 3',
        status: 'open',
        locationLabel: '장소 3',
        openTime: null,
        closeTime: '21:30',
        distanceM: 120,
        latitude: CENTER.lat + 120.4 * DEG_PER_M,
        longitude: CENTER.lng,
      },
    ]);
  });

  it('임베드된 트럭 정보가 없는 후보는 건너뛰고 경고를 남긴다', async () => {
    const { service } = setup([
      candidate(1, 100, { foodTruck: null }),
      candidate(2, 200),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => t.id)).toEqual([2]);
    expect(result.total).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it(`반경 안이 ${NEARBY_MAX_RESULTS}개를 넘으면 가까운 ${NEARBY_MAX_RESULTS}개만 담고 total·open_count 는 전체 기준`, async () => {
    const inside = NEARBY_MAX_RESULTS + 5;
    // 후보는 id 순(먼 것이 작은 id)으로 와서, id 순으로 자르면 가까운 트럭이 빠지는 배치
    const candidates = Array.from({ length: inside }, (_, i) =>
      candidate(i + 1, (inside - i) * 10, {
        status: i % 2 === 0 ? 'open' : 'preparing',
      }),
    );
    candidates.push(candidate(inside + 1, 4000)); // 반경 밖
    const { service } = setup(candidates);

    const result = await service.findNearby({ ...CENTER, radius: 3000 }, NOW);

    expect(result.total).toBe(inside);
    expect(result.openCount).toBe(Math.ceil(inside / 2));
    expect(result.foodTrucks).toHaveLength(NEARBY_MAX_RESULTS);
    expect(result.foodTrucks[0]).toMatchObject({ id: inside, distanceM: 10 });
    expect(result.foodTrucks.at(-1)).toMatchObject({
      id: inside - NEARBY_MAX_RESULTS + 1,
      distanceM: NEARBY_MAX_RESULTS * 10,
    });
    // 가장 먼 5개(id 1~5)가 빠진다.
    expect(result.foodTrucks.map((t) => t.id)).not.toContain(1);
  });

  it(`반경 안이 정확히 ${NEARBY_MAX_RESULTS}개면 모두 담는다`, async () => {
    const { service } = setup(
      Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => candidate(i + 1, i)),
    );

    const result = await service.findNearby({ ...CENTER, radius: 5000 }, NOW);

    expect(result.total).toBe(NEARBY_MAX_RESULTS);
    expect(result.foodTrucks).toHaveLength(NEARBY_MAX_RESULTS);
  });

  it('후보가 없으면 빈 목록과 0', async () => {
    const { service } = setup([]);

    await expect(
      service.findNearby({ ...CENTER, radius: 1000 }, NOW),
    ).resolves.toEqual({ total: 0, openCount: 0, foodTrucks: [] });
  });

  it('저장소 오류는 그대로 전달한다', async () => {
    const service = new CustomerService({
      findTodayCandidates: vi.fn(async () => {
        throw new InternalServerErrorException();
      }),
    } as unknown as CustomerRepository);

    await expect(
      service.findNearby({ ...CENTER, radius: 1000 }, NOW),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe('CustomerService.findByShareSlug', () => {
  const TODAY = '2026-12-09';
  const YESTERDAY = '2026-12-08';
  const SLUG = 'a1b2c3d4e5';
  const TRUCK: CustomerFoodTruck = {
    id: 3,
    name: '타코야끼 달인',
    description: '겉바속촉 타코야끼',
  };
  /** 트럭 영업 위치. 요청 위치는 여기서 정북으로 떨어뜨린다. */
  const PLACE = { latitude: 37.1234567, longitude: 127.1234567 };

  const session = (
    overrides: Partial<CustomerTodaySession> = {},
  ): CustomerTodaySession => ({
    id: 7,
    status: 'open',
    locationLabel: '행복아파트 정문 앞',
    ...PLACE,
    openTime: '16:00:00',
    closeTime: '21:00:00',
    ...overrides,
  });

  const ACTIVE_MENUS: CustomerMenu[] = [
    { id: 1, name: '타코야끼 8알', price: 5000, soldOutDate: null },
    { id: 2, name: '타코야끼 12알', price: 7000, soldOutDate: TODAY },
    { id: 4, name: '치즈 타코야끼', price: 6000, soldOutDate: YESTERDAY },
  ];

  const SNAPSHOTS: CustomerSessionMenu[] = [
    { id: 10, menuId: 1, name: '타코야끼 8알(오픈 때)', price: 4500 },
    { id: 11, menuId: 2, name: '타코야끼 12알', price: 7000 },
    { id: 12, menuId: null, name: '지운 메뉴', price: 3000 },
    { id: 13, menuId: 9, name: '못 찾는 메뉴', price: 2000 },
    { id: 14, menuId: 1, name: '같은 원본 두 번', price: 4500 },
  ];

  function setupDetail(
    options: {
      truck?: CustomerFoodTruck | null;
      session?: CustomerTodaySession | null;
      soldOut?: MenuSoldOutDate[];
    } = {},
  ) {
    const repo = {
      findFoodTruckByShareSlug: vi.fn(async (_slug: string) =>
        options.truck === undefined ? TRUCK : options.truck,
      ),
      findTodaySession: vi.fn(async (_id: number, _date: string) =>
        options.session === undefined ? null : options.session,
      ),
      findActiveMenus: vi.fn(async (_id: number) => ACTIVE_MENUS),
      findSessionMenus: vi.fn(async (_id: number) => SNAPSHOTS),
      findMenuSoldOutDates: vi.fn(
        async (_truckId: number, _ids: number[]) =>
          options.soldOut ?? [
            { id: 1, soldOutDate: TODAY },
            { id: 2, soldOutDate: YESTERDAY },
          ],
      ),
    };
    const service = new CustomerService(repo as unknown as CustomerRepository);
    return { service, repo };
  }

  const NULL_TODAY = {
    status: null,
    locationLabel: null,
    openTime: null,
    closeTime: null,
    distanceM: null,
    latitude: null,
    longitude: null,
  };

  const ACTIVE_VIEW = [
    { id: 1, name: '타코야끼 8알', price: 5000, isSoldOut: false },
    { id: 2, name: '타코야끼 12알', price: 7000, isSoldOut: true },
    { id: 4, name: '치즈 타코야끼', price: 6000, isSoldOut: false },
  ];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['대문자', 'A1b2c3d4e5'],
    ['65자', 'a'.repeat(65)],
    ['빈 문자열', ''],
    ['밑줄', 'a_b'],
    ['공백', 'a b'],
    ['한글', '타코야끼'],
    ['점', 'a.b'],
    ['퍼센트(디코딩된 슬래시 등)', 'a%2Fb'],
  ])(
    '슬러그 형식이 틀리면(%s) DB 를 조회하지 않고 404',
    async (_name, slug) => {
      const { service, repo } = setupDetail();

      const promise = service.findByShareSlug(slug, null, NOW);

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(promise).rejects.toHaveProperty(
        'message',
        FOOD_TRUCK_NOT_FOUND_MESSAGE,
      );
      expect(repo.findFoodTruckByShareSlug).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['서버 슬러그(10자)', 'a1b2c3d4e5'],
    ['시드 슬러그', 'seed-takoyaki'],
    ['64자', 'a'.repeat(64)],
    ['1자', 'a'],
  ])('형식이 맞는 슬러그(%s)는 조회한다', async (_name, slug) => {
    expect(SHARE_SLUG_PATTERN.test(slug)).toBe(true);
    const { service, repo } = setupDetail();

    await service.findByShareSlug(slug, null, NOW);

    expect(repo.findFoodTruckByShareSlug).toHaveBeenCalledWith(slug);
  });

  it('트럭이 없으면 형식 오류와 같은 메시지의 404, 세션은 조회하지 않는다', async () => {
    const { service, repo } = setupDetail({ truck: null });

    const promise = service.findByShareSlug(SLUG, null, NOW);

    await expect(promise).rejects.toBeInstanceOf(NotFoundException);
    await expect(promise).rejects.toHaveProperty(
      'message',
      FOOD_TRUCK_NOT_FOUND_MESSAGE,
    );
    expect(repo.findTodaySession).not.toHaveBeenCalled();
  });

  it('오늘 KST 날짜로 세션을 조회한다(UTC 로는 아직 전날)', async () => {
    const { service, repo } = setupDetail();

    await service.findByShareSlug(SLUG, null, NOW);

    expect(repo.findTodaySession).toHaveBeenCalledWith(TRUCK.id, TODAY);
  });

  it('KST 자정 직전(UTC 14:59)은 아직 전날이고, 품절도 그날 기준이다', async () => {
    const { service, repo } = setupDetail();

    const result = await service.findByShareSlug(
      SLUG,
      null,
      new Date('2026-12-08T14:59:59.999Z'),
    );

    expect(repo.findTodaySession).toHaveBeenCalledWith(TRUCK.id, YESTERDAY);
    // 전날 기준이라 sold_out_date 가 어제(12-08)인 메뉴가 품절이다.
    expect(result.menus.map((m) => [m.id, m.isSoldOut])).toEqual([
      [1, false],
      [2, false],
      [4, true],
    ]);
  });

  it('세션이 없으면 오늘 정보는 모두 null, 메뉴는 판매 중 메뉴(메뉴 id)', async () => {
    const { service, repo } = setupDetail({ session: null });

    const result = await service.findByShareSlug(
      SLUG,
      { latitude: 37.5, longitude: 127 },
      NOW,
    );

    expect(result).toEqual({
      id: TRUCK.id,
      name: TRUCK.name,
      description: TRUCK.description,
      ...NULL_TODAY,
      menus: ACTIVE_VIEW,
    });
    expect(repo.findActiveMenus).toHaveBeenCalledWith(TRUCK.id);
    expect(repo.findSessionMenus).not.toHaveBeenCalled();
  });

  it('preparing 이고 좌표가 없으면 status 까지 null, 메뉴는 판매 중 메뉴', async () => {
    const { service, repo } = setupDetail({
      session: session({
        status: 'preparing',
        locationLabel: null,
        latitude: null,
        longitude: null,
        openTime: '16:00:00',
      }),
    });

    const result = await service.findByShareSlug(
      SLUG,
      { latitude: 37.5, longitude: 127 },
      NOW,
    );

    expect(result).toEqual({
      id: TRUCK.id,
      name: TRUCK.name,
      description: TRUCK.description,
      ...NULL_TODAY,
      menus: ACTIVE_VIEW,
    });
    expect(repo.findSessionMenus).not.toHaveBeenCalled();
  });

  it('preparing 이고 좌표가 있으면 오늘 정보를 채우고, 메뉴는 판매 중 메뉴', async () => {
    const { service } = setupDetail({
      session: session({ status: 'preparing', closeTime: null }),
    });

    const result = await service.findByShareSlug(SLUG, null, NOW);

    expect(result).toEqual({
      id: TRUCK.id,
      name: TRUCK.name,
      description: TRUCK.description,
      status: 'preparing',
      locationLabel: '행복아파트 정문 앞',
      openTime: '16:00',
      closeTime: null,
      distanceM: null,
      ...PLACE,
      menus: ACTIVE_VIEW,
    });
  });

  it.each(['open', 'closed'] as const)(
    '%s 면 세션 스냅샷(스냅샷 id·이름·가격), 품절은 원본 메뉴를 한 번에 조회해 판정한다',
    async (status) => {
      const { service, repo } = setupDetail({ session: session({ status }) });

      const result = await service.findByShareSlug(SLUG, null, NOW);

      expect(result.status).toBe(status);
      expect(result.menus).toEqual([
        { id: 10, name: '타코야끼 8알(오픈 때)', price: 4500, isSoldOut: true },
        // 원본이 어제 품절이면 오늘은 품절 아님
        { id: 11, name: '타코야끼 12알', price: 7000, isSoldOut: false },
        // 원본이 지워졌으면(menu_id null) false
        { id: 12, name: '지운 메뉴', price: 3000, isSoldOut: false },
        // 원본을 못 찾으면 false
        { id: 13, name: '못 찾는 메뉴', price: 2000, isSoldOut: false },
        { id: 14, name: '같은 원본 두 번', price: 4500, isSoldOut: true },
      ]);
      expect(repo.findSessionMenus).toHaveBeenCalledWith(7);
      expect(repo.findMenuSoldOutDates).toHaveBeenCalledTimes(1);
      expect(repo.findMenuSoldOutDates).toHaveBeenCalledWith(
        TRUCK.id,
        [1, 2, 9],
      );
      expect(repo.findActiveMenus).not.toHaveBeenCalled();
    },
  );

  it('open 이어도 좌표가 없으면 오늘 정보는 null 이고 메뉴는 스냅샷', async () => {
    const { service } = setupDetail({
      session: session({ latitude: null, longitude: null }),
    });

    const result = await service.findByShareSlug(SLUG, null, NOW);

    expect(result).toMatchObject(NULL_TODAY);
    expect(result.menus.map((m) => m.id)).toEqual([10, 11, 12, 13, 14]);
  });

  it('스냅샷이 모두 원본 없이 저장됐으면 원본 메뉴 id 목록은 빈 배열', async () => {
    const { service, repo } = setupDetail({
      session: session(),
      soldOut: [],
    });
    repo.findSessionMenus.mockResolvedValueOnce([
      { id: 12, menuId: null, name: '지운 메뉴', price: 3000 },
    ]);

    const result = await service.findByShareSlug(SLUG, null, NOW);

    expect(result.menus).toEqual([
      { id: 12, name: '지운 메뉴', price: 3000, isSoldOut: false },
    ]);
    expect(repo.findMenuSoldOutDates).toHaveBeenCalledWith(TRUCK.id, []);
  });

  it('요청 위치를 받으면 반올림한 거리(m), 없으면 null', async () => {
    const { service } = setupDetail({ session: session() });
    const meters = 120.4;
    const from = {
      latitude: PLACE.latitude + meters * DEG_PER_M,
      longitude: PLACE.longitude,
    };

    const withLocation = await service.findByShareSlug(SLUG, from, NOW);
    const withoutLocation = await service.findByShareSlug(SLUG, null, NOW);

    expect(withLocation.distanceM).toBe(120);
    expect(withoutLocation.distanceM).toBeNull();
    expect(withoutLocation.latitude).toBe(PLACE.latitude);
  });

  it('같은 위치면 거리 0', async () => {
    const { service } = setupDetail({ session: session() });

    const result = await service.findByShareSlug(SLUG, PLACE, NOW);

    expect(result.distanceM).toBe(0);
  });

  it.each([
    'findFoodTruckByShareSlug',
    'findTodaySession',
    'findActiveMenus',
  ] as const)('저장소 오류(%s)는 그대로 전달한다', async (method) => {
    const { service, repo } = setupDetail();
    repo[method].mockRejectedValueOnce(new InternalServerErrorException());

    await expect(
      service.findByShareSlug(SLUG, null, NOW),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it.each(['findSessionMenus', 'findMenuSoldOutDates'] as const)(
    '저장소 오류(%s)는 그대로 전달한다',
    async (method) => {
      const { service, repo } = setupDetail({ session: session() });
      repo[method].mockRejectedValueOnce(new InternalServerErrorException());

      await expect(
        service.findByShareSlug(SLUG, null, NOW),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    },
  );
});
