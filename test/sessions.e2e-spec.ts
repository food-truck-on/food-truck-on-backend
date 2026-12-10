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
import { MenusRepository } from '../src/menus/menus.repository.js';
import { SessionsRepository } from '../src/sessions/sessions.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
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
/** KST 2026-12-10 00:00 */
const NEXT_DAY_NOW = new Date('2026-12-09T15:00:00.000Z');
const NEXT_DAY = '2026-12-10';

describe('Sessions (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
  let sessions: InMemorySessionsRepository;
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

  function today(truckId: number | string, authorization?: string) {
    const req = request(app.getHttpServer()).get(
      `/api/v1/food-trucks/${seg(truckId)}/sessions/today`,
    );
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  function getMine(authorization: string) {
    return request(app.getHttpServer())
      .get('/api/v1/food-trucks/me')
      .set('Authorization', authorization);
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    sessions = new InMemorySessionsRepository();
    foodTrucks.linkMenus(menus);
    foodTrucks.linkSessions(sessions);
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
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('GET /api/v1/food-trucks/:foodTruckId/sessions/today', () => {
    it('처음 부르면 오늘(KST) preparing 세션을 만들어 200 으로 명세의 키만 돌려준다', async () => {
      const { bearer, truckId } = await owner();

      const res = await today(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: expect.any(Number),
        date: TODAY,
        status: 'preparing',
        location_label: null,
        open_time: null,
        close_time: null,
        menu_count: 0,
        menus: [],
      });
      expect(Object.keys(res.body).sort()).toEqual([
        'close_time',
        'date',
        'id',
        'location_label',
        'menu_count',
        'menus',
        'open_time',
        'status',
      ]);
      expect([...sessions.sessions.values()]).toEqual([
        expect.objectContaining({
          id: res.body.id,
          foodTruckId: truckId,
          sessionDate: TODAY,
          status: 'preparing',
        }),
      ]);
    });

    it('두 번째 부르면 새로 만들지 않고 같은 세션을 돌려준다', async () => {
      const { bearer, truckId } = await owner();

      const first = await today(truckId, bearer).expect(200);
      const second = await today(truckId, bearer).expect(200);

      expect(second.body).toEqual(first.body);
      expect(sessions.sessions.size).toBe(1);
    });

    it('KST 날짜가 바뀌면 새 세션을 만들고, 어제 세션은 남는다', async () => {
      const { bearer, truckId } = await owner();
      const first = await today(truckId, bearer).expect(200);
      vi.setSystemTime(NEXT_DAY_NOW);
      const bearerNextDay = await login('code-2', 'kakao-owner');

      const res = await today(truckId, bearerNextDay);

      expect(res.status).toBe(200);
      expect(res.body.date).toBe(NEXT_DAY);
      expect(res.body.status).toBe('preparing');
      expect(res.body.id).not.toBe(first.body.id);
      expect(sessions.sessions.size).toBe(2);
      expect(sessions.sessions.get(first.body.id as number)?.sessionDate).toBe(
        TODAY,
      );
    });

    it('동시 생성 경쟁으로 INSERT 가 unique 위반(23505)이면 먼저 만든 세션을 다시 조회해 돌려준다', async () => {
      const { bearer, truckId } = await owner();
      let winnerId = 0;
      sessions.beforeCreate = () => {
        winnerId = sessions.seed({
          foodTruckId: truckId,
          sessionDate: TODAY,
        }).id;
      };

      const res = await today(truckId, bearer);

      expect(res.status).toBe(200);
      expect(winnerId).toBeGreaterThan(0);
      expect(res.body.id).toBe(winnerId);
      expect(sessions.sessions.size).toBe(1);
    });

    it('동시에 두 번 불러도 세션은 하나이고 둘 다 같은 id 를 받는다', async () => {
      const { bearer, truckId } = await owner();

      const [a, b] = await Promise.all([
        today(truckId, bearer),
        today(truckId, bearer),
      ]);

      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body.id).toBe(b.body.id);
      expect(sessions.sessions.size).toBe(1);
    });

    it('preparing 이면 트럭의 판매 중 메뉴만(비활성 제외) 메뉴 id 순으로 담는다', async () => {
      const { bearer, truckId } = await owner();
      const other = await owner('code-o', 'owner-o');
      const a = await menus.create({
        foodTruckId: truckId,
        name: '타코야끼 8알',
        price: 5000,
      });
      const off = await menus.create({
        foodTruckId: truckId,
        name: '판매 중지',
        price: 1000,
      });
      const c = await menus.create({
        foodTruckId: truckId,
        name: '치즈 타코야끼',
        price: 6000,
      });
      await menus.create({
        foodTruckId: other.truckId,
        name: '남의 메뉴',
        price: 1,
      });
      menus.set(off.id, { isActive: false });
      // 품절이어도 판매 중이면 담는다(품절은 오늘 화면의 메뉴 목록과 별개).
      menus.set(c.id, { soldOutDate: TODAY });

      const res = await today(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body.menus).toEqual([
        { id: a.id, name: '타코야끼 8알' },
        { id: c.id, name: '치즈 타코야끼' },
      ]);
      expect(res.body.menu_count).toBe(2);
      expect(Object.keys(res.body.menus[0]).sort()).toEqual(['id', 'name']);
    });

    it('open 세션이면 지금 메뉴가 아니라 오픈 때 저장한 스냅샷(id = 세션 메뉴 id)을 담는다', async () => {
      const { bearer, truckId } = await owner();
      const current = await menus.create({
        foodTruckId: truckId,
        name: '지금 메뉴',
        price: 5000,
      });
      const session = sessions.seed({
        foodTruckId: truckId,
        sessionDate: TODAY,
        status: 'open',
        locationLabel: '행복아파트 정문 앞',
        latitude: 37.5665,
        longitude: 126.978,
        openedAt: NOW,
      });
      const s1 = sessions.addSessionMenu(session.id, {
        menuId: current.id,
        name: '타코야끼 8알',
        price: 5000,
      });
      const s2 = sessions.addSessionMenu(session.id, {
        menuId: null,
        name: '지운 메뉴',
        price: 3000,
      });

      const res = await today(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: session.id,
        date: TODAY,
        status: 'open',
        location_label: '행복아파트 정문 앞',
        open_time: null,
        close_time: null,
        menu_count: 2,
        menus: [
          { id: s1.id, name: '타코야끼 8알' },
          { id: s2.id, name: '지운 메뉴' },
        ],
      });
      expect(sessions.sessions.size).toBe(1);
    });

    it('closed 세션도 스냅샷을 담고, 새 세션을 만들지 않는다', async () => {
      const { bearer, truckId } = await owner();
      await menus.create({
        foodTruckId: truckId,
        name: '지금 메뉴',
        price: 5000,
      });
      const session = sessions.seed({
        foodTruckId: truckId,
        sessionDate: TODAY,
        status: 'closed',
      });

      const res = await today(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: session.id,
        status: 'closed',
        menu_count: 0,
        menus: [],
      });
      expect(sessions.sessions.size).toBe(1);
    });

    it('FOOD-TRUCK-1 의 today_session 이 같은 세션·같은 menu_count 를 보여 준다', async () => {
      const { bearer, truckId } = await owner();
      await menus.create({
        foodTruckId: truckId,
        name: '타코야끼 8알',
        price: 5000,
      });
      const off = await menus.create({
        foodTruckId: truckId,
        name: '판매 중지',
        price: 1000,
      });
      menus.set(off.id, { isActive: false });

      const session = await today(truckId, bearer).expect(200);
      const mine = await getMine(bearer).expect(200);

      expect(mine.body.today_session).toEqual({
        status: 'preparing',
        location_label: null,
        menu_count: session.body.menu_count,
      });
      expect(session.body.menu_count).toBe(1);
    });

    it('다른 사장님의 트럭이면 403 FORBIDDEN, 세션을 만들지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');

      const res = await today(a.truckId, b.bearer);

      expect(res.status).toBe(403);
      expect(res.body).toEqual(errorBody('FORBIDDEN'));
      expect(sessions.sessions.size).toBe(0);
    });

    it('없는 트럭이면 404 NOT_FOUND, 세션을 만들지 않는다', async () => {
      const { bearer, truckId } = await owner();

      const res = await today(truckId + 100, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(sessions.sessions.size).toBe(0);
    });

    it.each(INVALID_IDS)(
      ':foodTruckId 가 %s 이면 400 BAD_REQUEST',
      async (truckId) => {
        const { bearer } = await owner();

        const res = await today(truckId, bearer);

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        expect(sessions.sessions.size).toBe(0);
      },
    );

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const res = await today(1);

      expect(res.status).toBe(401);
      expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
    });

    it.each<[string, () => void]>([
      [
        '트럭 조회',
        () =>
          vi
            .spyOn(foodTrucks, 'findById')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '세션 조회',
        () =>
          vi
            .spyOn(sessions, 'findByFoodTruckAndDate')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '세션 생성',
        () =>
          vi
            .spyOn(sessions, 'create')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '판매 중 메뉴 조회',
        () =>
          vi
            .spyOn(menus, 'findActiveByFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, breakIt) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, truckId } = await owner();
        breakIt();

        const res = await today(truckId, bearer);

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
      },
    );

    it('스냅샷 조회 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, truckId } = await owner();
      sessions.seed({
        foodTruckId: truckId,
        sessionDate: TODAY,
        status: 'open',
      });
      vi.spyOn(sessions, 'listSessionMenus').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await today(truckId, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  it('Swagger 문서에 오늘 세션 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op =
      res.body.paths['/api/v1/food-trucks/{foodTruckId}/sessions/today']?.get;
    expect(op).toBeDefined();
    expect(op.security).toEqual([{ bearer: [] }]);
    expect(op.tags).toEqual(['Sessions']);
    expect(Object.keys(op.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '500',
    ]);
    const params = (
      op.parameters as { name: string; in: string; schema: unknown }[]
    ).filter((p) => p.in === 'path');
    expect(params).toEqual([
      expect.objectContaining({
        name: 'foodTruckId',
        schema: { type: 'integer', minimum: 1 },
      }),
    ]);
    const schemas = res.body.components.schemas;
    expect(
      Object.keys(schemas.TodaySessionResponseDto.properties).sort(),
    ).toEqual([
      'close_time',
      'date',
      'id',
      'location_label',
      'menu_count',
      'menus',
      'open_time',
      'status',
    ]);
    for (const key of ['location_label', 'open_time', 'close_time']) {
      expect(schemas.TodaySessionResponseDto.properties[key]).toMatchObject({
        type: 'string',
        nullable: true,
      });
    }
    expect(schemas.TodaySessionResponseDto.properties.menus).toMatchObject({
      type: 'array',
      items: { $ref: '#/components/schemas/TodaySessionMenuDto' },
    });
    expect(Object.keys(schemas.TodaySessionMenuDto.properties).sort()).toEqual([
      'id',
      'name',
    ]);
  });
});
