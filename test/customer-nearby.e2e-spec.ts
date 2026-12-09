import { Test } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
} from '../src/auth/oauth/oauth-provider.client.js';
import { EARTH_RADIUS_M } from '../src/common/geo/distance.js';
import {
  CustomerRepository,
  NEARBY_MAX_CANDIDATES,
} from '../src/customer/customer.repository.js';
import { FoodTrucksRepository } from '../src/food-trucks/food-trucks.repository.js';
import { LocationsRepository } from '../src/locations/locations.repository.js';
import { MenusRepository } from '../src/menus/menus.repository.js';
import { NotificationsRepository } from '../src/notifications/notifications.repository.js';
import { PUSH_SENDER } from '../src/notifications/push-sender.js';
import type { StoreSession } from '../src/sessions/session.model.js';
import { SessionsRepository } from '../src/sessions/sessions.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryCustomerRepository } from './support/customer-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryLocationsRepository } from './support/location-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import {
  FakePushSender,
  InMemoryNotificationsRepository,
} from './support/notification-fakes.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

const NEARBY = '/api/v1/customer/food-trucks/nearby';

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
const YESTERDAY = '2026-12-08';

/** 요청 위치 */
const CENTER = { latitude: 37.5, longitude: 127 };
/** 위도 1m 에 해당하는 도 */
const DEG_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);

/** 요청 위치에서 북(+)·남(-)으로 `meters` */
const north = (meters: number) => ({
  latitude: CENTER.latitude + meters * DEG_PER_M,
  longitude: CENTER.longitude,
});
/** 요청 위치에서 동(+)·서(-)로 `meters` (같은 위도, 거리는 거의 같다) */
const east = (meters: number) => ({
  latitude: CENTER.latitude,
  longitude:
    CENTER.longitude +
    (meters * DEG_PER_M) / Math.cos((CENTER.latitude * Math.PI) / 180),
});

const nearbyQuery = (extra: Record<string, string> = {}) =>
  new URLSearchParams({
    lat: String(CENTER.latitude),
    lng: String(CENTER.longitude),
    ...extra,
  }).toString();

describe('Customer nearby (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
  let sessions: InMemorySessionsRepository;
  let locations: InMemoryLocationsRepository;
  let customer: InMemoryCustomerRepository;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;

  let ownerSeq = 0;

  /** 트럭을 심는다(사장님마다 하나). */
  async function truck(name: string, shareSlug: string) {
    ownerSeq += 1;
    const created = await foodTrucks.create({
      ownerId: 1000 + ownerSeq,
      name,
      shareSlug,
    });
    return created.id;
  }

  /** 트럭의 세션을 심는다. 기본은 오늘·open·좌표 없음. */
  function session(
    foodTruckId: number,
    values: Partial<Omit<StoreSession, 'id' | 'foodTruckId'>> = {},
  ) {
    return sessions.seed({
      foodTruckId,
      sessionDate: TODAY,
      status: 'open',
      ...values,
    });
  }

  function getNearby(query: string) {
    return request(app.getHttpServer()).get(`${NEARBY}?${query}`);
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    sessions = new InMemorySessionsRepository();
    locations = new InMemoryLocationsRepository();
    customer = new InMemoryCustomerRepository(sessions, foodTrucks);
    foodTrucks.linkMenus(menus);
    foodTrucks.linkSessions(sessions);
    sessions.linkLocations(locations);
    sessions.linkMenus(menus);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(FoodTrucksRepository)
      .useValue(foodTrucks)
      .overrideProvider(MenusRepository)
      .useValue(menus)
      .overrideProvider(SessionsRepository)
      .useValue(sessions)
      .overrideProvider(LocationsRepository)
      .useValue(locations)
      .overrideProvider(CustomerRepository)
      .useValue(customer)
      // 오픈하면 알림 발송이 시작된다. 실제 Supabase·푸시 서비스에 접속하지 않게 가짜로 바꾼다.
      .overrideProvider(NotificationsRepository)
      .useValue(new InMemoryNotificationsRepository(foodTrucks))
      .overrideProvider(PUSH_SENDER)
      .useValue(new FakePushSender())
      .overrideProvider(OAUTH_CLIENTS)
      .useValue(oauth)
      .compile();

    app = moduleRef.createNestApplication();
    setupApp(app, { swaggerEnabled: true });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    // Date 만 고정한다(타이머는 실제로 두어 HTTP 요청이 멈추지 않게 한다).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    users.users.clear();
    foodTrucks.clear();
    menus.clear();
    sessions.clear();
    locations.clear();
    customer.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** 반경 안/밖, 상태, 날짜, 위치 유무가 섞인 배치 */
  async function seedNeighborhood() {
    const takoyaki = await truck('타코야끼 달인', 'takoyaki-dalin');
    const tteok = await truck('길거리 떡볶이', 'street-tteokbokki');
    const closed = await truck('종료한 트럭', 'closed-truck');
    const far = await truck('조금 먼 트럭', 'far-truck');
    const yesterday = await truck('어제 트럭', 'yesterday-truck');
    const noLocation = await truck('위치 없는 트럭', 'no-location');
    const tie = await truck('같은 거리 트럭', 'tie-truck');

    session(takoyaki, {
      status: 'open',
      locationLabel: '행복아파트 정문 앞',
      ...north(300),
      openTime: '16:00:00',
      closeTime: '21:00:00',
    });
    session(tteok, {
      status: 'preparing',
      locationLabel: '중앙공원 주차장 입구',
      ...east(120),
    });
    session(closed, {
      status: 'closed',
      locationLabel: '바로 옆',
      ...north(50),
    });
    session(far, { status: 'open', locationLabel: '먼 곳', ...north(1500) });
    session(yesterday, {
      sessionDate: YESTERDAY,
      status: 'open',
      locationLabel: '어제 장소',
      ...north(10),
    });
    session(noLocation, { status: 'preparing' });
    session(tie, { status: 'open', locationLabel: '남쪽', ...north(-300) });

    return { takoyaki, tteok, closed, far, yesterday, noLocation, tie };
  }

  it('기본 반경 1000m: 오늘 preparing·open·좌표 있는 반경 안 트럭만, 거리·id 순으로 돌려준다', async () => {
    const ids = await seedNeighborhood();

    const res = await getNearby(nearbyQuery());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      total: 3,
      open_count: 2,
      food_trucks: [
        {
          id: ids.tteok,
          share_slug: 'street-tteokbokki',
          name: '길거리 떡볶이',
          status: 'preparing',
          location_label: '중앙공원 주차장 입구',
          open_time: null,
          close_time: null,
          distance_m: 120,
          ...east(120),
        },
        {
          id: ids.takoyaki,
          share_slug: 'takoyaki-dalin',
          name: '타코야끼 달인',
          status: 'open',
          location_label: '행복아파트 정문 앞',
          open_time: '16:00',
          close_time: '21:00',
          distance_m: 300,
          ...north(300),
        },
        {
          id: ids.tie,
          share_slug: 'tie-truck',
          name: '같은 거리 트럭',
          status: 'open',
          location_label: '남쪽',
          open_time: null,
          close_time: null,
          distance_m: 300,
          ...north(-300),
        },
      ],
    });
    // 오늘 KST 날짜로 조회한다(UTC 로는 아직 어제).
    expect(customer.lastQuery?.date).toBe(TODAY);
  });

  it('radius 를 넓히면 반경 밖이던 트럭도 들어온다', async () => {
    const ids = await seedNeighborhood();

    const res = await getNearby(nearbyQuery({ radius: '2000' }));

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.open_count).toBe(3);
    expect((res.body.food_trucks as { id: number }[]).map((t) => t.id)).toEqual(
      [ids.tteok, ids.takoyaki, ids.tie, ids.far],
    );
    expect(res.body.food_trucks[3].distance_m).toBe(1500);
  });

  it('반경 안 트럭이 200개를 넘으면 가까운 200개만 담고 total·open_count 는 반경 안 전체 수', async () => {
    const count = 205;
    const ids: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = await truck(`트럭 ${i}`, `truck-${i}`);
      ids.push(id);
      // 먼저 만든(id 가 작은) 트럭일수록 멀다. id 순으로 자르면 가까운 트럭이 빠지는 배치다.
      session(id, {
        status: i % 2 === 0 ? 'open' : 'preparing',
        locationLabel: `장소 ${i}`,
        ...north((count - i) * 10),
      });
    }
    const outside = await truck('반경 밖 트럭', 'outside-many');
    session(outside, { ...north(3500) });

    const res = await getNearby(nearbyQuery({ radius: '3000' }));

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(count);
    expect(res.body.open_count).toBe(Math.ceil(count / 2));
    const items = res.body.food_trucks as { id: number; distance_m: number }[];
    expect(items).toHaveLength(200);
    expect(items.map((t) => t.id)).toEqual(ids.slice(count - 200).reverse());
    expect(items[0].distance_m).toBe(10);
    expect(items[199].distance_m).toBe(2000);
  });

  it(`검색 상자 안 후보가 ${NEARBY_MAX_CANDIDATES}개를 넘으면 ${NEARBY_MAX_CANDIDATES}개까지만 본다`, async () => {
    expect(NEARBY_MAX_CANDIDATES).toBe(999);
    const count = NEARBY_MAX_CANDIDATES + 1;
    for (let i = 0; i < count; i += 1) {
      const id = await truck(`후보 ${i}`, `candidate-${i}`);
      session(id, { ...north(i) });
    }

    const res = await getNearby(nearbyQuery({ radius: '5000' }));

    expect(res.status).toBe(200);
    // 실제 저장소처럼 id 순 999개만 후보가 되어, 마지막(가장 먼) 1개가 빠진다.
    expect(res.body.total).toBe(NEARBY_MAX_CANDIDATES);
    expect(res.body.food_trucks).toHaveLength(200);
  });

  it('radius 경계: 정확히 radius 인 트럭은 들어오고 1m 더 먼 트럭은 빠진다', async () => {
    const edge = await truck('경계 트럭', 'edge-truck');
    const outside = await truck('경계 밖 트럭', 'outside-truck');
    session(edge, { ...north(500) });
    session(outside, { ...east(501) });

    const res = await getNearby(nearbyQuery({ radius: '500' }));

    expect(res.status).toBe(200);
    expect(res.body.food_trucks).toEqual([
      expect.objectContaining({ id: edge, distance_m: 500 }),
    ]);
  });

  it('응답 항목에는 사장님 정보·세션 id 가 없다', async () => {
    await seedNeighborhood();

    const res = await getNearby(nearbyQuery());

    for (const item of res.body.food_trucks as Record<string, unknown>[]) {
      expect(Object.keys(item).sort()).toEqual([
        'close_time',
        'distance_m',
        'id',
        'latitude',
        'location_label',
        'longitude',
        'name',
        'open_time',
        'share_slug',
        'status',
      ]);
    }
    expect(JSON.stringify(res.body)).not.toContain('owner');
  });

  it('주변에 트럭이 없으면 빈 목록', async () => {
    const res = await getNearby(nearbyQuery());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 0, open_count: 0, food_trucks: [] });
  });

  it('인증 헤더 없이도, 이상한 Authorization 헤더가 있어도 200', async () => {
    await seedNeighborhood();

    const anonymous = await getNearby(nearbyQuery());
    const garbage = await getNearby(nearbyQuery()).set(
      'Authorization',
      'Bearer not-a-token',
    );

    expect(anonymous.status).toBe(200);
    expect(garbage.status).toBe(200);
    expect(garbage.body).toEqual(anonymous.body);
  });

  it('사장님 흐름(세션 → 위치 설정 → 오픈 → 종료)이 손님 목록에 그대로 보인다', async () => {
    oauth.kakao.profiles.set('code-1', {
      providerId: 'kakao-owner',
      nickname: '사장님',
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: 'code-1' })
      .expect(200);
    const bearer = `Bearer ${login.body.access_token as string}`;
    const registered = await request(app.getHttpServer())
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인' })
      .expect(201);
    const truckId = registered.body.id as number;
    const shareSlug = foodTrucks.foodTrucks.get(truckId)?.shareSlug;
    await request(app.getHttpServer())
      .post(`/api/v1/food-trucks/${truckId}/menus`)
      .set('Authorization', bearer)
      .send({ name: '타코야끼 8알', price: 5000 })
      .expect(201);
    const today = await request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
    const sessionId = today.body.id as number;
    const here = 'lat=37.1234567&lng=127.1234567';

    // 위치를 정하기 전에는 보이지 않는다.
    expect((await getNearby(here)).body.total).toBe(0);

    await request(app.getHttpServer())
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send({
        latitude: 37.1234567,
        longitude: 127.1234567,
        location_label: '행복아파트 정문 앞',
        open_time: '16:00',
        close_time: '21:00',
      })
      .expect(200);
    const preparing = await getNearby(here);
    expect(preparing.body).toEqual({
      total: 1,
      open_count: 0,
      food_trucks: [
        {
          id: truckId,
          share_slug: shareSlug,
          name: '타코야끼 달인',
          status: 'preparing',
          location_label: '행복아파트 정문 앞',
          open_time: '16:00',
          close_time: '21:00',
          distance_m: 0,
          latitude: 37.1234567,
          longitude: 127.1234567,
        },
      ],
    });

    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/open`)
      .set('Authorization', bearer)
      .expect(200);
    const opened = await getNearby(here);
    expect(opened.body).toMatchObject({
      total: 1,
      open_count: 1,
      food_trucks: [{ id: truckId, status: 'open' }],
    });

    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/close`)
      .set('Authorization', bearer)
      .expect(200);
    expect((await getNearby(here)).body).toEqual({
      total: 0,
      open_count: 0,
      food_trucks: [],
    });
  });

  it.each([
    ['lat 누락', 'lng=127'],
    ['lng 누락', 'lat=37.5'],
    ['둘 다 누락', ''],
    ['lat 빈 문자열', 'lat=&lng=127'],
    ['lat 공백', 'lat=%20&lng=127'],
    ['lat 앞 공백', 'lat=%2037.5&lng=127'],
    ['lat 문자', 'lat=abc&lng=127'],
    ['lat NaN', 'lat=NaN&lng=127'],
    ['lat Infinity', 'lat=Infinity&lng=127'],
    ['lat 1e999', 'lat=1e999&lng=127'],
    ['lat 소수점 뒤 숫자 없음', 'lat=37.&lng=127'],
    ['lng 소수점 앞 숫자 없음', 'lat=37.5&lng=.5'],
    ['lat 범위 초과', 'lat=90.5&lng=127'],
    ['lat 범위 미만', 'lat=-91&lng=127'],
    ['lng 범위 초과', 'lat=37.5&lng=180.1'],
    ['lng 범위 미만', 'lat=37.5&lng=-181'],
    ['lat 여러 번', 'lat=37.5&lat=37.6&lng=127'],
    ['radius 99', 'lat=37.5&lng=127&radius=99'],
    ['radius 5001', 'lat=37.5&lng=127&radius=5001'],
    ['radius 소수', 'lat=37.5&lng=127&radius=1000.5'],
    ['radius 빈 문자열', 'lat=37.5&lng=127&radius='],
    ['radius 문자', 'lat=37.5&lng=127&radius=abc'],
  ])('%s 는 400 BAD_REQUEST', async (_name, query) => {
    const res = await getNearby(query);

    expect(res.status).toBe(400);
    expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    expect(customer.lastQuery).toBeNull();
  });

  it.each([
    ['위도 경계 -90', 'lat=-90&lng=0'],
    ['위도 경계 90', 'lat=90&lng=0'],
    ['경도 경계 -180', 'lat=0&lng=-180'],
    ['경도 경계 180', 'lat=0&lng=180'],
    ['radius 100', 'lat=37.5&lng=127&radius=100'],
    ['radius 5000', 'lat=37.5&lng=127&radius=5000'],
    ['모르는 쿼리는 무시', 'lat=37.5&lng=127&foo=bar'],
  ])('%s 는 200', async (_name, query) => {
    const res = await getNearby(query);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 0, open_count: 0, food_trucks: [] });
  });

  it('DB 오류는 원문을 숨기고 500 INTERNAL_SERVER_ERROR', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    customer.findTodayCandidatesError = new Error('secret db detail');

    const res = await getNearby(nearbyQuery());

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('Swagger 문서에 목록 경로가 인증 표시 없이 쿼리 파라미터·응답 코드와 함께 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op = res.body.paths['/api/v1/customer/food-trucks/nearby']?.get;
    expect(op).toBeDefined();
    expect(op.security).toBeUndefined();
    expect(op.tags).toEqual(['Customer']);
    expect(Object.keys(op.responses).sort()).toEqual([
      '200',
      '400',
      '429',
      '500',
    ]);
    const params = (
      op.parameters as { name: string; in: string; required: boolean }[]
    )
      .filter((p) => p.in === 'query')
      .map(({ name, required }) => ({ name, required }))
      .sort((a, b) => a.name.localeCompare(b.name));
    expect(params).toEqual([
      { name: 'lat', required: true },
      { name: 'lng', required: true },
      { name: 'radius', required: false },
    ]);
  });
});
