import { Test } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
} from '../src/auth/oauth/oauth-provider.client.js';
import { FoodTrucksRepository } from '../src/food-trucks/food-trucks.repository.js';
import { LocationsRepository } from '../src/locations/locations.repository.js';
import { MenusRepository } from '../src/menus/menus.repository.js';
import { SessionsRepository } from '../src/sessions/sessions.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryLocationsRepository } from './support/location-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

/** 경로 조각. 공백 등은 인코딩해 서버가 원문 그대로 받게 한다. */
const seg = (value: number | string) => encodeURIComponent(String(value));

/** 양의 정수가 아닌 경로 파라미터 원문 */
const INVALID_IDS = ['abc', '0', '-1', '1.5', '01', '1e3', ' 1', '+1', '1.0'];

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
/** KST 2026-12-08 00:30 */
const YESTERDAY_NOW = new Date('2026-12-07T15:30:00.000Z');
const YESTERDAY = '2026-12-08';

const NOT_PREPARING = '준비 중인 세션에만 어제 메뉴를 가져올 수 있습니다.';

const LOCATION_BODY = {
  latitude: 37.1234567,
  longitude: 127.1234567,
  location_label: '행복아파트 정문 앞',
};

describe('MENU-5 어제 메뉴 가져오기 (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
  let sessions: InMemorySessionsRepository;
  let locations: InMemoryLocationsRepository;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;

  async function login(code: string, providerId: string) {
    oauth.kakao.profiles.set(code, { providerId, nickname: '사장님' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: code })
      .expect(200);
    return `Bearer ${res.body.access_token as string}`;
  }

  /** 로그인하고 트럭을 등록한다. */
  async function owner(code = 'code-1', providerId = 'kakao-owner') {
    const bearer = await login(code, providerId);
    const res = await request(app.getHttpServer())
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인' })
      .expect(201);
    return { bearer, truckId: res.body.id as number };
  }

  function getToday(truckId: number, bearer: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
  }

  async function todaySession(truckId: number, bearer: string) {
    const res = await getToday(truckId, bearer);
    return res.body.id as number;
  }

  function listMenus(truckId: number, bearer: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/menus`)
      .set('Authorization', bearer)
      .expect(200);
  }

  async function addMenu(
    truckId: number,
    bearer: string,
    name: string,
    price = 5000,
  ) {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/food-trucks/${truckId}/menus`)
      .set('Authorization', bearer)
      .send({ name, price })
      .expect(201);
    return res.body.id as number;
  }

  function sessionAction(
    sessionId: number,
    bearer: string,
    action: 'open' | 'close',
  ) {
    return request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/${action}`)
      .set('Authorization', bearer)
      .expect(200);
  }

  /** 어제(KST) 세션을 위치 설정 → 오픈 → 종료해 판매 중 메뉴 스냅샷을 남긴다. 시계는 오늘로 되돌린다. */
  async function sellYesterday(truckId: number, bearer: string) {
    vi.setSystemTime(YESTERDAY_NOW);
    const sessionId = await todaySession(truckId, bearer);
    await request(app.getHttpServer())
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send(LOCATION_BODY)
      .expect(200);
    await sessionAction(sessionId, bearer, 'open');
    await sessionAction(sessionId, bearer, 'close');
    vi.setSystemTime(NOW);
    return sessionId;
  }

  function importYesterday(sessionId: number | string, authorization?: string) {
    const req = request(app.getHttpServer()).post(
      `/api/v1/sessions/${seg(sessionId)}/menus/import-yesterday`,
    );
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  /** 트럭 + 메뉴 2개 + 어제 판 기록 + 오늘 세션(가져오기 직전) */
  async function readyToImport() {
    const truck = await owner();
    const first = await addMenu(truck.truckId, truck.bearer, '타코야끼 8알');
    const second = await addMenu(truck.truckId, truck.bearer, '치즈 타코야끼');
    const yesterdayId = await sellYesterday(truck.truckId, truck.bearer);
    const sessionId = await todaySession(truck.truckId, truck.bearer);
    return { ...truck, first, second, yesterdayId, sessionId };
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    sessions = new InMemorySessionsRepository();
    locations = new InMemoryLocationsRepository();
    foodTrucks.linkMenus(menus);
    foodTrucks.linkSessions(sessions);
    sessions.linkLocations(locations);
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
      .overrideProvider(OAUTH_CLIENTS)
      .useValue(oauth)
      .compile();

    app = moduleRef.createNestApplication();
    setupApp(app);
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
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('어제 판 메뉴를 되살리고(판매 중지·이름 변경), 지운 메뉴는 새로 만들고, 다시 불러도 그대로다', async () => {
    const { bearer, truckId } = await owner();
    const renamed = await addMenu(truckId, bearer, '타코야끼 8알', 5000);
    const soldOut = await addMenu(truckId, bearer, '치즈 타코야끼', 6000);
    const deleted = await addMenu(truckId, bearer, '단종 메뉴', 7000);
    const yesterdayId = await sellYesterday(truckId, bearer);
    expect(sessions.snapshotsOf(yesterdayId)).toHaveLength(3);

    // 오늘: 이름·가격을 바꾸며 판매 중지, 하나는 오늘 품절, 하나는 삭제, 어제 안 판 메뉴는 비활성
    await request(app.getHttpServer())
      .put(`/api/v1/food-trucks/${truckId}/menus/${renamed}`)
      .set('Authorization', bearer)
      .send({
        name: '타코야끼 8알 (리뉴얼)',
        price: 5500,
        is_sold_out: false,
        is_active: false,
      })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/v1/food-trucks/${truckId}/menus/${soldOut}/sold-out`)
      .set('Authorization', bearer)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/food-trucks/${truckId}/menus/${deleted}`)
      .set('Authorization', bearer)
      .expect(204);
    const notSold = await addMenu(truckId, bearer, '어제 안 판 메뉴', 3000);
    menus.set(notSold, { isActive: false });
    // 삭제는 스냅샷의 menu_id 만 비운다
    expect(sessions.snapshotsOf(yesterdayId).map((s) => s.menuId)).toEqual([
      renamed,
      soldOut,
      null,
    ]);

    const sessionId = await todaySession(truckId, bearer);
    const before = await getToday(truckId, bearer);
    expect(before.body.menus).toEqual([{ id: soldOut, name: '치즈 타코야끼' }]);

    // 본문은 보내도 무시
    const res = await importYesterday(sessionId, bearer).send({
      imported_count: 99,
    });

    expect(res.status).toBe(200);
    const recreated = res.body.menus[2]?.id as number;
    expect(recreated).toBeGreaterThan(notSold);
    expect(res.body).toEqual({
      imported_count: 3,
      menus: [
        {
          id: renamed,
          name: '타코야끼 8알 (리뉴얼)',
          price: 5500,
          is_sold_out: false,
        },
        { id: soldOut, name: '치즈 타코야끼', price: 6000, is_sold_out: true },
        { id: recreated, name: '단종 메뉴', price: 7000, is_sold_out: false },
      ],
    });
    expect(Object.keys(res.body).sort()).toEqual(['imported_count', 'menus']);
    // 어제 스냅샷이 새 메뉴로 이어졌다
    expect(sessions.snapshotsOf(yesterdayId).map((s) => s.menuId)).toEqual([
      renamed,
      soldOut,
      recreated,
    ]);

    const list = await listMenus(truckId, bearer);
    expect(
      list.body.map((m: { id: number; is_active: boolean }) => [
        m.id,
        m.is_active,
      ]),
    ).toEqual([
      [renamed, true],
      [soldOut, true],
      [notSold, false],
      [recreated, true],
    ]);

    // 다시 불러도 같은 결과, 메뉴 수 그대로
    const again = await importYesterday(sessionId, bearer).expect(200);
    expect(again.body).toEqual(res.body);
    expect((await listMenus(truckId, bearer)).body).toHaveLength(4);

    // STORE-SESSION-1(preparing)의 menus 에 반영된다
    const today = await getToday(truckId, bearer);
    expect(today.body).toMatchObject({
      id: sessionId,
      date: TODAY,
      status: 'preparing',
      menu_count: 3,
      menus: [
        { id: renamed, name: '타코야끼 8알 (리뉴얼)' },
        { id: soldOut, name: '치즈 타코야끼' },
        { id: recreated, name: '단종 메뉴' },
      ],
    });
  });

  it('같은 메뉴를 가리키는 스냅샷이 여러 개여도 한 번만 처리한다', async () => {
    const { bearer, sessionId, yesterdayId, first, second } =
      await readyToImport();
    sessions.addSessionMenu(yesterdayId, {
      menuId: first,
      name: '타코야끼 8알',
      price: 5000,
    });

    const res = await importYesterday(sessionId, bearer).expect(200);

    expect(res.body.imported_count).toBe(2);
    expect(res.body.menus.map((m: { id: number }) => m.id)).toEqual([
      first,
      second,
    ]);
  });

  it('어제 세션이 없으면 0건', async () => {
    const { bearer, truckId } = await owner();
    const menuId = await addMenu(truckId, bearer, '타코야끼 8알');
    menus.set(menuId, { isActive: false });
    const sessionId = await todaySession(truckId, bearer);

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ imported_count: 0, menus: [] });
    expect(menus.menus.get(menuId)?.isActive).toBe(false);
  });

  it('어제 세션을 오픈하지 않았으면(스냅샷 없음) 0건', async () => {
    const { bearer, truckId } = await owner();
    await addMenu(truckId, bearer, '타코야끼 8알');
    sessions.seed({ foodTruckId: truckId, sessionDate: YESTERDAY });
    const sessionId = await todaySession(truckId, bearer);

    const res = await importYesterday(sessionId, bearer).expect(200);

    expect(res.body).toEqual({ imported_count: 0, menus: [] });
  });

  it('"어제"는 그 세션 날짜의 하루 전이다(그저께 세션은 보지 않는다)', async () => {
    const { bearer, truckId } = await owner();
    const before = sessions.seed({
      foodTruckId: truckId,
      sessionDate: '2026-12-07',
      status: 'closed',
    });
    sessions.addSessionMenu(before.id, {
      menuId: null,
      name: '그저께 메뉴',
      price: 1000,
    });
    const sessionId = await todaySession(truckId, bearer);

    const res = await importYesterday(sessionId, bearer).expect(200);

    expect(res.body).toEqual({ imported_count: 0, menus: [] });
    expect(menus.menus.size).toBe(0);
  });

  it.each([
    ['open', '오늘 오픈한 세션'],
    ['closed', '종료한 세션'],
  ] as const)(
    '%s 세션(%s)이면 409, 메뉴를 바꾸지 않는다',
    async (status, _label) => {
      const { bearer, sessionId, first } = await readyToImport();
      menus.set(first, { isActive: false });
      const session = sessions.sessions.get(sessionId);
      if (session) {
        session.status = status;
      }

      const res = await importYesterday(sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: { code: 'CONFLICT', message: NOT_PREPARING },
      });
      expect(menus.menus.get(first)?.isActive).toBe(false);
    },
  );

  it('실제로 오픈한 세션에서 부르면 409', async () => {
    const { bearer, sessionId } = await readyToImport();
    await request(app.getHttpServer())
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send(LOCATION_BODY)
      .expect(200);
    await sessionAction(sessionId, bearer, 'open');

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(NOT_PREPARING);
  });

  it.each(INVALID_IDS)('sessionId 가 %j 이면 400', async (id) => {
    const { bearer } = await owner();

    const res = await importYesterday(id, bearer);

    expect(res.status).toBe(400);
    expect(res.body).toEqual(errorBody('BAD_REQUEST'));
  });

  it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
    const res = await importYesterday(1);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
  });

  it('다른 사장님 트럭의 세션이면 403 FORBIDDEN, 메뉴를 바꾸지 않는다', async () => {
    const { sessionId, first, truckId } = await readyToImport();
    menus.set(first, { isActive: false });
    const sizeBefore = (await menus.findByFoodTruck(truckId)).length;
    const other = await login('code-2', 'kakao-other');

    const res = await importYesterday(sessionId, other);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: { code: 'FORBIDDEN', message: '내 영업 세션이 아닙니다.' },
    });
    expect(menus.menus.get(first)?.isActive).toBe(false);
    expect(await menus.findByFoodTruck(truckId)).toHaveLength(sizeBefore);
  });

  it('세션이 없으면 404 NOT_FOUND', async () => {
    const { bearer } = await owner();

    const res = await importYesterday(999, bearer);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: '영업 세션을 찾을 수 없습니다.' },
    });
  });

  it('되살리기 중 DB 오류면 500(원문 비노출), 다시 부르면 끝난다', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { bearer, sessionId, first, second } = await readyToImport();
    menus.set(first, { isActive: false });
    vi.spyOn(menus, 'activateInFoodTruck').mockRejectedValueOnce(
      new Error('db down (secret detail)'),
    );

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(500);
    expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
    expect(menus.menus.get(first)?.isActive).toBe(false);

    const retry = await importYesterday(sessionId, bearer).expect(200);
    expect(retry.body.menus.map((m: { id: number }) => m.id)).toEqual([
      first,
      second,
    ]);
    expect(menus.menus.get(first)?.isActive).toBe(true);
  });

  it('스냅샷 잇기가 실패하면 만든 메뉴를 지우고 500, 다시 부르면 한 벌만 생긴다', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { bearer, truckId, sessionId, second } = await readyToImport();
    await request(app.getHttpServer())
      .delete(`/api/v1/food-trucks/${truckId}/menus/${second}`)
      .set('Authorization', bearer)
      .expect(204);
    vi.spyOn(sessions, 'linkSessionMenus').mockRejectedValueOnce(
      new Error('update failed (secret detail)'),
    );

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
    expect((await listMenus(truckId, bearer)).body).toHaveLength(1);

    const retry = await importYesterday(sessionId, bearer).expect(200);
    expect(retry.body.imported_count).toBe(2);
    expect((await listMenus(truckId, bearer)).body).toHaveLength(2);
    await importYesterday(sessionId, bearer).expect(200);
    expect((await listMenus(truckId, bearer)).body).toHaveLength(2);
  });

  it('스냅샷 잇기가 0행이면 만든 메뉴를 지우고 500, 다시 부르면 한 벌만 생긴다', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { bearer, truckId, sessionId, second } = await readyToImport();
    await request(app.getHttpServer())
      .delete(`/api/v1/food-trucks/${truckId}/menus/${second}`)
      .set('Authorization', bearer)
      .expect(204);
    sessions.linkSessionMenusNoRows = true;

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(500);
    expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
    expect((await listMenus(truckId, bearer)).body).toHaveLength(1);

    const retry = await importYesterday(sessionId, bearer).expect(200);
    expect(retry.body.imported_count).toBe(2);
    expect((await listMenus(truckId, bearer)).body).toHaveLength(2);
    await importYesterday(sessionId, bearer).expect(200);
    expect((await listMenus(truckId, bearer)).body).toHaveLength(2);
  });

  it.each([
    [
      '세션 조회',
      () =>
        vi
          .spyOn(sessions, 'findById')
          .mockRejectedValueOnce(new Error('db down (secret detail)')),
    ],
    [
      '어제 스냅샷 조회',
      () =>
        vi
          .spyOn(sessions, 'listSessionMenus')
          .mockRejectedValueOnce(new Error('db down (secret detail)')),
    ],
    [
      '메뉴 생성',
      () =>
        vi
          .spyOn(menus, 'create')
          .mockRejectedValueOnce(new Error('db down (secret detail)')),
    ],
  ])('%s 중 DB 오류면 500, 원문을 내보내지 않는다', async (_label, breakIt) => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { bearer, truckId, sessionId, second } = await readyToImport();
    await request(app.getHttpServer())
      .delete(`/api/v1/food-trucks/${truckId}/menus/${second}`)
      .set('Authorization', bearer)
      .expect(204);
    breakIt();

    const res = await importYesterday(sessionId, bearer);

    expect(res.status).toBe(500);
    expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
  });

  it('Swagger 문서에 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op =
      res.body.paths['/api/v1/sessions/{sessionId}/menus/import-yesterday']
        ?.post;
    expect(op).toBeDefined();
    expect(op.security).toEqual([{ bearer: [] }]);
    expect(op.tags).toEqual(['Menus']);
    expect(Object.keys(op.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '409',
      '500',
    ]);
    expect(op.requestBody).toBeUndefined();
    const params = (
      op.parameters as { name: string; in: string; schema: unknown }[]
    ).filter((p) => p.in === 'path');
    expect(params).toEqual([
      expect.objectContaining({
        name: 'sessionId',
        schema: { type: 'integer', minimum: 1 },
      }),
    ]);
    const schemas = res.body.components.schemas;
    expect(
      Object.keys(schemas.ImportYesterdayMenusResponseDto.properties).sort(),
    ).toEqual(['imported_count', 'menus']);
    expect(Object.keys(schemas.ImportedMenuDto.properties).sort()).toEqual([
      'id',
      'is_sold_out',
      'name',
      'price',
    ]);
  });
});
