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
import { CustomerRepository } from '../src/customer/customer.repository.js';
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

const DETAIL = '/api/v1/customer/food-trucks';
const NOT_FOUND_BODY = {
  error: { code: 'NOT_FOUND', message: '푸드트럭을 찾을 수 없습니다.' },
};

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
const YESTERDAY = '2026-12-08';

/** 트럭 영업 위치 */
const PLACE = { latitude: 37.1234567, longitude: 127.1234567 };
/** 위도 1m 에 해당하는 도 */
const DEG_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);
/** 영업 위치에서 정북으로 120m 떨어진 요청 위치 */
const HERE = `lat=${(PLACE.latitude + 120 * DEG_PER_M).toFixed(7)}&lng=${PLACE.longitude}`;

const NULL_TODAY = {
  status: null,
  location_label: null,
  open_time: null,
  close_time: null,
  distance_m: null,
  latitude: null,
  longitude: null,
};

describe('Customer truck detail (e2e)', () => {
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

  /** 트럭의 세션을 심는다. 기본은 오늘·preparing·좌표 없음. */
  function session(
    foodTruckId: number,
    values: Partial<Omit<StoreSession, 'id' | 'foodTruckId'>> = {},
  ) {
    return sessions.seed({ foodTruckId, sessionDate: TODAY, ...values });
  }

  function getDetail(path: string) {
    return request(app.getHttpServer()).get(`${DETAIL}/${path}`);
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    sessions = new InMemorySessionsRepository();
    locations = new InMemoryLocationsRepository();
    customer = new InMemoryCustomerRepository(sessions, foodTrucks, menus);
    foodTrucks.linkMenus(menus);
    foodTrucks.linkSessions(sessions);
    sessions.linkLocations(locations);
    sessions.linkMenus(menus);
    menus.linkSessions(sessions);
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

  it('사장님 흐름(등록 → 세션 → 위치 → 메뉴 → 오픈 → 품절 → 이름 변경 → 종료)이 상세에 단계마다 반영된다', async () => {
    const server = app.getHttpServer();
    oauth.kakao.profiles.set('code-1', {
      providerId: 'kakao-owner',
      nickname: '사장님',
    });
    const login = await request(server)
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: 'code-1' })
      .expect(200);
    const bearer = `Bearer ${login.body.access_token as string}`;

    // 1. 등록: 세션도 메뉴도 없다.
    const registered = await request(server)
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인' })
      .expect(201);
    const truckId = registered.body.id as number;
    const slug = foodTrucks.foodTrucks.get(truckId)?.shareSlug as string;
    expect(slug).toMatch(/^[a-z0-9]{10}$/);
    expect((await getDetail(slug).expect(200)).body).toEqual({
      id: truckId,
      name: '타코야끼 달인',
      description: null,
      ...NULL_TODAY,
      menus: [],
    });

    // 2. 오늘 세션(preparing, 위치 없음): 오늘 정보는 아직 null.
    const today = await request(server)
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
    const sessionId = today.body.id as number;
    expect((await getDetail(`${slug}?${HERE}`).expect(200)).body).toEqual({
      id: truckId,
      name: '타코야끼 달인',
      description: null,
      ...NULL_TODAY,
      menus: [],
    });

    // 3. 위치 설정: preparing 정보와 거리가 채워진다.
    await request(server)
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send({
        ...PLACE,
        location_label: '행복아파트 정문 앞',
        open_time: '16:00',
        close_time: '21:00',
      })
      .expect(200);
    const located = await getDetail(`${slug}?${HERE}`).expect(200);
    expect(located.body).toEqual({
      id: truckId,
      name: '타코야끼 달인',
      description: null,
      status: 'preparing',
      location_label: '행복아파트 정문 앞',
      open_time: '16:00',
      close_time: '21:00',
      distance_m: 120,
      ...PLACE,
      menus: [],
    });

    // 4. 메뉴 추가: preparing 이라 판매 중 메뉴(메뉴 id)가 바로 보인다.
    const added: { id: number }[] = [];
    for (const [name, price] of [
      ['타코야끼 8알', 5000],
      ['타코야끼 12알', 7000],
    ] as const) {
      const res = await request(server)
        .post(`/api/v1/food-trucks/${truckId}/menus`)
        .set('Authorization', bearer)
        .send({ name, price })
        .expect(201);
      added.push(res.body as { id: number });
    }
    const [eight, twelve] = added;
    expect((await getDetail(slug).expect(200)).body.menus).toEqual([
      { id: eight.id, name: '타코야끼 8알', price: 5000, is_sold_out: false },
      { id: twelve.id, name: '타코야끼 12알', price: 7000, is_sold_out: false },
    ]);

    // 5. 오픈: 메뉴가 세션 스냅샷(세션 메뉴 id)으로 바뀐다.
    await request(server)
      .post(`/api/v1/sessions/${sessionId}/open`)
      .set('Authorization', bearer)
      .expect(200);
    const [snapEight, snapTwelve] = sessions.snapshotsOf(sessionId);
    const opened = await getDetail(slug).expect(200);
    expect(opened.body).toMatchObject({ status: 'open', distance_m: null });
    expect(opened.body.menus).toEqual([
      {
        id: snapEight.id,
        name: '타코야끼 8알',
        price: 5000,
        is_sold_out: false,
      },
      {
        id: snapTwelve.id,
        name: '타코야끼 12알',
        price: 7000,
        is_sold_out: false,
      },
    ]);

    // 6. 품절 토글은 원본 메뉴로 판정해 반영된다.
    await request(server)
      .put(`/api/v1/food-trucks/${truckId}/menus/${eight.id}/sold-out`)
      .set('Authorization', bearer)
      .expect(200);
    const soldOut = await getDetail(slug).expect(200);
    expect(
      (soldOut.body.menus as { is_sold_out: boolean }[]).map(
        (m) => m.is_sold_out,
      ),
    ).toEqual([true, false]);
    // 원본 메뉴 품절 날짜는 한 번에 조회한다.
    expect(customer.soldOutLookups.at(-1)).toEqual([eight.id, twelve.id]);

    // 7. 오픈 뒤 이름·가격 변경은 반영되지 않는다(스냅샷 값).
    await request(server)
      .put(`/api/v1/food-trucks/${truckId}/menus/${twelve.id}`)
      .set('Authorization', bearer)
      .send({
        name: '타코야끼 12알 (새 이름)',
        price: 9000,
        is_sold_out: false,
      })
      .expect(200);
    const renamed = await getDetail(slug).expect(200);
    expect(renamed.body.menus[1]).toEqual({
      id: snapTwelve.id,
      name: '타코야끼 12알',
      price: 7000,
      is_sold_out: false,
    });

    // 8. 종료: closed 도 오늘 정보와 스냅샷을 보여 준다.
    await request(server)
      .post(`/api/v1/sessions/${sessionId}/close`)
      .set('Authorization', bearer)
      .expect(200);
    const closed = await getDetail(`${slug}?${HERE}`).expect(200);
    expect(closed.body).toEqual({
      id: truckId,
      name: '타코야끼 달인',
      description: null,
      status: 'closed',
      location_label: '행복아파트 정문 앞',
      open_time: '16:00',
      close_time: '21:00',
      distance_m: 120,
      ...PLACE,
      menus: [
        {
          id: snapEight.id,
          name: '타코야끼 8알',
          price: 5000,
          is_sold_out: true,
        },
        {
          id: snapTwelve.id,
          name: '타코야끼 12알',
          price: 7000,
          is_sold_out: false,
        },
      ],
    });

    // 9. 원본 메뉴를 지우면 스냅샷은 남고 품절은 false.
    await request(server)
      .delete(`/api/v1/food-trucks/${truckId}/menus/${eight.id}`)
      .set('Authorization', bearer)
      .expect(204);
    const deleted = await getDetail(slug).expect(200);
    expect(deleted.body.menus[0]).toEqual({
      id: snapEight.id,
      name: '타코야끼 8알',
      price: 5000,
      is_sold_out: false,
    });
  });

  it('open 세션에서 품절이던 원본 메뉴를 지우면(MENU-4) 스냅샷 항목은 남고 is_sold_out 은 false', async () => {
    const server = app.getHttpServer();
    oauth.kakao.profiles.set('code-del', {
      providerId: 'kakao-owner-del',
      nickname: '사장님',
    });
    const login = await request(server)
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: 'code-del' })
      .expect(200);
    const bearer = `Bearer ${login.body.access_token as string}`;
    const registered = await request(server)
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인' })
      .expect(201);
    const truckId = registered.body.id as number;
    const slug = foodTrucks.foodTrucks.get(truckId)?.shareSlug as string;
    const menu = await request(server)
      .post(`/api/v1/food-trucks/${truckId}/menus`)
      .set('Authorization', bearer)
      .send({ name: '타코야끼 8알', price: 5000 })
      .expect(201);
    const menuId = menu.body.id as number;
    const today = await request(server)
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
    const sessionId = today.body.id as number;
    await request(server)
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send({ ...PLACE, location_label: '행복아파트 정문 앞' })
      .expect(200);
    await request(server)
      .post(`/api/v1/sessions/${sessionId}/open`)
      .set('Authorization', bearer)
      .expect(200);
    const [snapshot] = sessions.snapshotsOf(sessionId);
    // 오픈 뒤 이름·가격을 바꿔 두어, 삭제 뒤에도 스냅샷 값이 나오는지 본다.
    await request(server)
      .put(`/api/v1/food-trucks/${truckId}/menus/${menuId}`)
      .set('Authorization', bearer)
      .send({ name: '바뀐 이름', price: 9000, is_sold_out: false })
      .expect(200);

    // 품절 토글로 true 가 된 것을 먼저 확인한다.
    await request(server)
      .put(`/api/v1/food-trucks/${truckId}/menus/${menuId}/sold-out`)
      .set('Authorization', bearer)
      .expect(200);
    const soldOut = await getDetail(slug).expect(200);
    expect(soldOut.body.status).toBe('open');
    expect(soldOut.body.menus).toEqual([
      {
        id: snapshot.id,
        name: '타코야끼 8알',
        price: 5000,
        is_sold_out: true,
      },
    ]);

    // 원본 메뉴 삭제(MENU-4): 스냅샷은 남고(menu_id null) 품절은 false.
    await request(server)
      .delete(`/api/v1/food-trucks/${truckId}/menus/${menuId}`)
      .set('Authorization', bearer)
      .expect(204);
    expect(sessions.snapshotsOf(sessionId)[0].menuId).toBeNull();
    const deleted = await getDetail(slug).expect(200);
    expect(deleted.body.status).toBe('open');
    expect(deleted.body.menus).toEqual([
      {
        id: snapshot.id,
        name: '타코야끼 8알',
        price: 5000,
        is_sold_out: false,
      },
    ]);
  });

  it('세션이 없는 트럭은 200, 오늘 정보는 null, 메뉴는 판매 중 메뉴만(오늘 품절 반영)', async () => {
    const id = await truck('길거리 떡볶이', 'seed-tteokbokki');
    const kept = await menus.create({
      foodTruckId: id,
      name: '떡볶이',
      price: 4000,
    });
    const soldOut = await menus.create({
      foodTruckId: id,
      name: '순대',
      price: 4500,
    });
    const yesterdaySoldOut = await menus.create({
      foodTruckId: id,
      name: '튀김',
      price: 3000,
    });
    const inactive = await menus.create({
      foodTruckId: id,
      name: '어묵',
      price: 2000,
    });
    menus.set(soldOut.id, { soldOutDate: TODAY });
    menus.set(yesterdaySoldOut.id, { soldOutDate: YESTERDAY });
    menus.set(inactive.id, { isActive: false });
    // 어제 세션은 오늘 정보가 아니다.
    session(id, { sessionDate: YESTERDAY, status: 'closed', ...PLACE });

    const res = await getDetail(`seed-tteokbokki?${HERE}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id,
      name: '길거리 떡볶이',
      description: null,
      ...NULL_TODAY,
      menus: [
        { id: kept.id, name: '떡볶이', price: 4000, is_sold_out: false },
        { id: soldOut.id, name: '순대', price: 4500, is_sold_out: true },
        {
          id: yesterdaySoldOut.id,
          name: '튀김',
          price: 3000,
          is_sold_out: false,
        },
      ],
    });
  });

  it('사장님이 트럭 이름·소개글을 바꾸면(FOOD-TRUCK-3) 같은 공유 슬러그의 상세에 바로 반영된다', async () => {
    const server = app.getHttpServer();
    oauth.kakao.profiles.set('code-1', {
      providerId: 'kakao-owner',
      nickname: '사장님',
    });
    const login = await request(server)
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: 'code-1' })
      .expect(200);
    const bearer = `Bearer ${login.body.access_token as string}`;

    // 등록 때 소개글을 함께 넣는다.
    const registered = await request(server)
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인', description: '  겉바속촉 타코야끼  ' })
      .expect(201);
    const truckId = registered.body.id as number;
    const slug = foodTrucks.foodTrucks.get(truckId)?.shareSlug as string;
    const before = await getDetail(slug).expect(200);
    expect(before.body).toMatchObject({
      id: truckId,
      name: '타코야끼 달인',
      description: '겉바속촉 타코야끼',
    });

    // 이름·소개글 수정: 공유 슬러그는 그대로라 같은 링크로 새 값이 보인다.
    const updated = await request(server)
      .put(`/api/v1/food-trucks/${truckId}`)
      .set('Authorization', bearer)
      .send({ name: '타코야끼 명인', description: '새 소개글' })
      .expect(200);
    expect(updated.body.share_url).toBe(registered.body.share_url);
    expect(foodTrucks.foodTrucks.get(truckId)?.shareSlug).toBe(slug);
    expect((await getDetail(slug).expect(200)).body).toMatchObject({
      id: truckId,
      name: '타코야끼 명인',
      description: '새 소개글',
    });

    // 소개글을 생략하면(PUT) 지워져 상세에서도 null 이다.
    await request(server)
      .put(`/api/v1/food-trucks/${truckId}`)
      .set('Authorization', bearer)
      .send({ name: '타코야끼 명인' })
      .expect(200);
    expect((await getDetail(slug).expect(200)).body).toMatchObject({
      name: '타코야끼 명인',
      description: null,
    });
  });

  it('응답에는 사장님 정보·share_slug·세션 id·날짜가 없다', async () => {
    const id = await truck('타코야끼 달인', 'takoyaki-dalin');
    session(id, { status: 'open', locationLabel: '정문', ...PLACE });

    const res = await getDetail('takoyaki-dalin').expect(200);

    expect(Object.keys(res.body).sort()).toEqual([
      'close_time',
      'description',
      'distance_m',
      'id',
      'latitude',
      'location_label',
      'longitude',
      'menus',
      'name',
      'open_time',
      'status',
    ]);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('owner');
    expect(text).not.toContain('takoyaki-dalin');
    expect(text).not.toContain(TODAY);
  });

  it('KST 날짜 경계: UTC 로는 같은 날이어도 KST 자정이 지나면 전날 세션은 보이지 않는다', async () => {
    const id = await truck('타코야끼 달인', 'takoyaki-dalin');
    session(id, { sessionDate: YESTERDAY, status: 'open', ...PLACE });

    vi.setSystemTime(new Date('2026-12-08T14:59:59.000Z'));
    const before = await getDetail('takoyaki-dalin').expect(200);
    vi.setSystemTime(new Date('2026-12-08T15:00:00.000Z'));
    const after = await getDetail('takoyaki-dalin').expect(200);

    expect(before.body.status).toBe('open');
    expect(after.body).toMatchObject(NULL_TODAY);
  });

  it.each([
    ['없는 슬러그', 'no-such-truck', true],
    ['대문자', 'Takoyaki-Dalin', false],
    ['65자', 'a'.repeat(65), false],
    ['밑줄', 'takoyaki_dalin', false],
    ['한글(인코딩)', encodeURIComponent('타코야끼'), false],
    ['점', 'a.b', false],
  ])('%s 는 404 NOT_FOUND (같은 메시지)', async (_name, slug, looksUp) => {
    await truck('타코야끼 달인', 'takoyaki-dalin');

    const res = await getDetail(slug);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND_BODY);
    // 형식이 틀린 슬러그는 DB 를 조회하지 않는다.
    expect(customer.shareSlugLookups).toEqual(looksUp ? [slug] : []);
  });

  it('64자 슬러그는 형식이 맞아 조회한다', async () => {
    const slug = 'a'.repeat(64);
    await truck('긴 슬러그 트럭', slug);

    const res = await getDetail(slug);

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('긴 슬러그 트럭');
  });

  it('nearby 경로는 상세가 아니라 목록으로 간다(라우트 충돌 없음)', async () => {
    const list = await getDetail('nearby?lat=37.5&lng=127');
    const missingQuery = await getDetail('nearby');

    expect(list.status).toBe(200);
    expect(list.body).toEqual({ total: 0, open_count: 0, food_trucks: [] });
    // 목록은 lat·lng 가 필수라 400(상세였다면 404)
    expect(missingQuery.status).toBe(400);
    expect(customer.shareSlugLookups).toEqual([]);
  });

  it.each([
    ['lat 만', 'lat=37.5'],
    ['lng 만', 'lng=127'],
    ['lat 빈 문자열', 'lat=&lng=127'],
    ['lat 문자', 'lat=abc&lng=127'],
    ['lat NaN', 'lat=NaN&lng=127'],
    ['lat 1e999', 'lat=1e999&lng=127'],
    ['lat 지수 표기', 'lat=3.75e1&lng=127'],
    ['lat 범위 초과', 'lat=90.5&lng=127'],
    ['lng 범위 미만', 'lat=37.5&lng=-181'],
    ['lat 여러 번', 'lat=37.5&lat=37.6&lng=127'],
  ])('%s 는 400 BAD_REQUEST', async (_name, query) => {
    await truck('타코야끼 달인', 'takoyaki-dalin');

    const res = await getDetail(`takoyaki-dalin?${query}`);

    expect(res.status).toBe(400);
    expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    expect(customer.shareSlugLookups).toEqual([]);
  });

  it('lat·lng 를 보냈지만 오늘 위치가 없으면 distance_m 은 null', async () => {
    const id = await truck('타코야끼 달인', 'takoyaki-dalin');
    session(id, { status: 'preparing' });

    const res = await getDetail(`takoyaki-dalin?${HERE}`).expect(200);

    expect(res.body).toMatchObject(NULL_TODAY);
  });

  it('인증 헤더 없이도, 이상한 Authorization 헤더가 있어도 200', async () => {
    const id = await truck('타코야끼 달인', 'takoyaki-dalin');
    session(id, { status: 'open', ...PLACE });

    const anonymous = await getDetail('takoyaki-dalin');
    const garbage = await getDetail('takoyaki-dalin').set(
      'Authorization',
      'Bearer not-a-token',
    );

    expect(anonymous.status).toBe(200);
    expect(garbage.status).toBe(200);
    expect(garbage.body).toEqual(anonymous.body);
  });

  it('DB 오류는 원문을 숨기고 500 INTERNAL_SERVER_ERROR', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    customer.findFoodTruckByShareSlugError = new Error('secret db detail');

    const res = await getDetail('takoyaki-dalin');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('Swagger 문서에 상세 경로가 인증 표시 없이 경로·쿼리 파라미터·응답 코드와 함께 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op = res.body.paths['/api/v1/customer/food-trucks/{shareSlug}']?.get;
    expect(op).toBeDefined();
    expect(op.security).toBeUndefined();
    expect(op.tags).toEqual(['Customer']);
    expect(Object.keys(op.responses).sort()).toEqual([
      '200',
      '400',
      '404',
      '429',
      '500',
    ]);
    const params = (
      op.parameters as { name: string; in: string; required: boolean }[]
    )
      .map(({ name, in: where, required }) => ({ name, in: where, required }))
      .sort((a, b) => a.name.localeCompare(b.name));
    expect(params).toEqual([
      { name: 'lat', in: 'query', required: false },
      { name: 'lng', in: 'query', required: false },
      { name: 'shareSlug', in: 'path', required: true },
    ]);
    // 목록 경로도 그대로 있다.
    expect(
      res.body.paths['/api/v1/customer/food-trucks/nearby']?.get,
    ).toBeDefined();
  });
});
