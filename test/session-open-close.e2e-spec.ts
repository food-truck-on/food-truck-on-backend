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
import { NotificationsRepository } from '../src/notifications/notifications.repository.js';
import { PUSH_SENDER } from '../src/notifications/push-sender.js';
import { SessionsRepository } from '../src/sessions/sessions.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryLocationsRepository } from './support/location-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import {
  FakePushSender,
  InMemoryNotificationsRepository,
} from './support/notification-fakes.js';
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
const YESTERDAY = '2026-12-08';

const LOCATION_BODY = {
  latitude: 37.1234567,
  longitude: 127.1234567,
  location_label: '행복아파트 정문 앞',
};

describe('Session open/close (e2e)', () => {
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
  /** 테스트 env(vitest.config.e2e.ts) 의 OAUTH_REDIRECT_URI origin */
  const frontOrigin = new URL(process.env.OAUTH_REDIRECT_URI as string).origin;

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
    return {
      bearer,
      truckId: res.body.id as number,
      shareUrl: res.body.share_url as string,
    };
  }

  function getToday(truckId: number, bearer: string) {
    return request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
  }

  /** 오늘 세션(STORE-SESSION-1)을 만들어 id 를 돌려준다. */
  async function todaySession(truckId: number, bearer: string) {
    const res = await getToday(truckId, bearer);
    return res.body.id as number;
  }

  function getMine(bearer: string) {
    return request(app.getHttpServer())
      .get('/api/v1/food-trucks/me')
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

  function setLocation(sessionId: number, bearer: string) {
    return request(app.getHttpServer())
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send(LOCATION_BODY);
  }

  function post(
    action: 'open' | 'close',
    sessionId: number | string,
    authorization?: string,
  ) {
    const req = request(app.getHttpServer()).post(
      `/api/v1/sessions/${seg(sessionId)}/${action}`,
    );
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  /** 트럭 + 판매 중 메뉴 + 위치를 갖춘 오늘 세션(오픈 직전) */
  async function readySession() {
    const truck = await owner();
    await addMenu(truck.truckId, truck.bearer, '타코야끼 8알');
    const sessionId = await todaySession(truck.truckId, truck.bearer);
    await setLocation(sessionId, truck.bearer).expect(200);
    return { ...truck, sessionId };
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
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('오늘 세션 → 위치 설정 → 오픈 → 영업 중 이동 → 종료 전체 흐름', async () => {
    const { bearer, truckId, shareUrl } = await owner();
    const first = await addMenu(truckId, bearer, '타코야끼 8알', 5000);
    const soldOut = await addMenu(truckId, bearer, '치즈 타코야끼', 6000);
    const inactive = await addMenu(truckId, bearer, '단종 메뉴', 7000);
    menus.set(inactive, { isActive: false });
    await request(app.getHttpServer())
      .put(`/api/v1/food-trucks/${truckId}/menus/${soldOut}/sold-out`)
      .set('Authorization', bearer)
      .expect(200);
    const sessionId = await todaySession(truckId, bearer);
    await setLocation(sessionId, bearer).expect(200);

    // 오픈 (본문은 보내도 무시)
    const opened = await post('open', sessionId, bearer).send({
      status: 'closed',
    });

    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({
      id: sessionId,
      status: 'open',
      opened_at: NOW.toISOString(),
      share_url: `${frontOrigin}/t/${foodTrucks.foodTrucks.get(truckId)?.shareSlug}`,
    });
    expect(opened.body.share_url).toBe(shareUrl);
    expect(Object.keys(opened.body).sort()).toEqual([
      'id',
      'opened_at',
      'share_url',
      'status',
    ]);
    expect(sessions.sessions.get(sessionId)).toMatchObject({
      status: 'open',
      openedAt: NOW,
    });
    // 스냅샷: 판매 중 메뉴만(품절 포함, 비활성 제외), 이름·가격 복사
    expect(
      sessions
        .snapshotsOf(sessionId)
        .map(({ menuId, name, price }) => ({ menuId, name, price })),
    ).toEqual([
      { menuId: first, name: '타코야끼 8알', price: 5000 },
      { menuId: soldOut, name: '치즈 타코야끼', price: 6000 },
    ]);

    // 오픈 뒤 메뉴를 추가해도 메뉴 수는 스냅샷 기준
    await addMenu(truckId, bearer, '새 메뉴');
    const today = await getToday(truckId, bearer);
    expect(today.body).toMatchObject({
      id: sessionId,
      date: TODAY,
      status: 'open',
      menu_count: 2,
      menus: [
        { id: expect.any(Number), name: '타코야끼 8알' },
        { id: expect.any(Number), name: '치즈 타코야끼' },
      ],
    });
    const mine = await getMine(bearer);
    expect(mine.body.today_session).toEqual({
      status: 'open',
      location_label: '행복아파트 정문 앞',
      menu_count: 2,
    });

    // 다시 오픈하면 409
    const again = await post('open', sessionId, bearer);
    expect(again.status).toBe(409);
    expect(again.body).toEqual({
      error: {
        code: 'CONFLICT',
        message: '이미 오픈했거나 영업이 종료된 세션입니다.',
      },
    });
    expect(sessions.snapshotsOf(sessionId)).toHaveLength(2);

    // 영업 중 이동
    await setLocation(sessionId, bearer).expect(200);

    // 종료
    vi.setSystemTime(new Date('2026-12-08T15:40:00.000Z'));
    const closed = await post('close', sessionId, bearer).send({ x: 1 });
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({ id: sessionId, status: 'closed' });
    expect(sessions.sessions.get(sessionId)).toMatchObject({
      status: 'closed',
      openedAt: NOW,
      closedAt: new Date('2026-12-08T15:40:00.000Z'),
    });

    // 다시 종료하면 409
    const closeAgain = await post('close', sessionId, bearer);
    expect(closeAgain.status).toBe(409);
    expect(closeAgain.body).toEqual({
      error: { code: 'CONFLICT', message: '이미 영업이 종료된 세션입니다.' },
    });

    // 종료 뒤 위치 변경은 409
    const move = await setLocation(sessionId, bearer);
    expect(move.status).toBe(409);
    expect(move.body).toEqual(errorBody('CONFLICT'));

    // 종료 뒤에도 메뉴 수는 스냅샷 기준
    const afterClose = await getToday(truckId, bearer);
    expect(afterClose.body).toMatchObject({ status: 'closed', menu_count: 2 });
  });

  describe('POST /api/v1/sessions/:sessionId/open', () => {
    it('어제 세션이면 409, 오픈하지 않는다', async () => {
      const { bearer, truckId } = await owner();
      await addMenu(truckId, bearer, '타코야끼 8알');
      const yesterday = sessions.seed({
        foodTruckId: truckId,
        sessionDate: YESTERDAY,
        ...LOCATION_BODY,
        locationLabel: '어제 위치',
      });

      const res = await post('open', yesterday.id, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: {
          code: 'CONFLICT',
          message: '오늘 영업 세션만 오픈할 수 있습니다.',
        },
      });
      expect(sessions.sessions.get(yesterday.id)?.status).toBe('preparing');
    });

    it('위치를 정하지 않았으면 409, 오픈하지 않는다', async () => {
      const { bearer, truckId } = await owner();
      await addMenu(truckId, bearer, '타코야끼 8알');
      const sessionId = await todaySession(truckId, bearer);

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: { code: 'CONFLICT', message: '영업 위치를 먼저 설정해 주세요.' },
      });
      expect(sessions.sessions.get(sessionId)?.status).toBe('preparing');
    });

    it('판매 중 메뉴가 0개면(비활성만 있어도) 409, 오픈하지 않는다', async () => {
      const { bearer, truckId } = await owner();
      const inactive = await addMenu(truckId, bearer, '단종 메뉴');
      menus.set(inactive, { isActive: false });
      const sessionId = await todaySession(truckId, bearer);
      await setLocation(sessionId, bearer).expect(200);

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: {
          code: 'CONFLICT',
          message: '판매 중인 메뉴를 1개 이상 등록해 주세요.',
        },
      });
      expect(sessions.sessions.get(sessionId)?.status).toBe('preparing');
      expect(sessions.snapshotsOf(sessionId)).toEqual([]);
    });

    it('종료된 세션이면 409', async () => {
      const { bearer, sessionId } = await readySession();
      await post('open', sessionId, bearer).expect(200);
      await post('close', sessionId, bearer).expect(200);

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body.error.message).toBe(
        '이미 오픈했거나 영업이 종료된 세션입니다.',
      );
    });

    it('확인 뒤 다른 요청이 먼저 오픈하면(DB 함수가 SESSION_NOT_PREPARING 으로 거절) 409, 메뉴를 저장하지 않는다', async () => {
      const { bearer, sessionId } = await readySession();
      sessions.beforeOpenWithSnapshot = () => {
        const session = sessions.sessions.get(sessionId);
        if (session) {
          session.status = 'open';
        }
      };

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body.error.message).toBe(
        '이미 오픈했거나 영업이 종료된 세션입니다.',
      );
      expect(sessions.snapshotsOf(sessionId)).toEqual([]);
    });

    it('확인 뒤 판매 중 메뉴가 모두 내려가면(DB 함수가 SESSION_MENU_REQUIRED 로 거절) 409, 상태 그대로', async () => {
      const { bearer, sessionId } = await readySession();
      sessions.beforeOpenWithSnapshot = () => {
        for (const menu of menus.menus.values()) {
          menus.set(menu.id, { isActive: false });
        }
      };

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body.error.message).toBe(
        '판매 중인 메뉴를 1개 이상 등록해 주세요.',
      );
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        openedAt: null,
      });
      expect(sessions.snapshotsOf(sessionId)).toEqual([]);
    });

    it('확인 뒤 세션이 지워지면(DB 함수가 SESSION_NOT_FOUND 로 거절) 404', async () => {
      const { bearer, sessionId } = await readySession();
      sessions.beforeOpenWithSnapshot = () => {
        sessions.sessions.delete(sessionId);
      };

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: '영업 세션을 찾을 수 없습니다.' },
      });
    });

    it('오픈 DB 함수가 실패하면(트랜잭션 롤백) 500, 상태가 preparing 그대로이고 스냅샷이 없으며 다시 오픈할 수 있다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, truckId, sessionId } = await readySession();
      sessions.openWithSnapshotError = new Error(
        'insert failed (secret detail)',
      );

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        openedAt: null,
      });
      expect(sessions.snapshotsOf(sessionId)).toEqual([]);
      const today = await getToday(truckId, bearer);
      expect(today.body).toMatchObject({ status: 'preparing', menu_count: 1 });

      // 바뀐 것이 없으므로 다시 오픈할 수 있다.
      await post('open', sessionId, bearer).expect(200);
      expect(sessions.snapshotsOf(sessionId)).toHaveLength(1);
    });

    it('이전 시도의 잔여 스냅샷이 있어도 오픈하면 스냅샷은 판매 중 메뉴 한 벌이다', async () => {
      const { bearer, truckId, sessionId } = await readySession();
      await addMenu(truckId, bearer, '치즈 타코야끼');
      sessions.addSessionMenu(sessionId, {
        menuId: null,
        name: '잔여 행',
        price: 1000,
      });

      await post('open', sessionId, bearer).expect(200);

      expect(sessions.snapshotsOf(sessionId).map(({ name }) => name)).toEqual([
        '타코야끼 8알',
        '치즈 타코야끼',
      ]);
      const today = await getToday(truckId, bearer);
      expect(today.body).toMatchObject({
        status: 'open',
        menu_count: 2,
        menus: [
          { id: expect.any(Number), name: '타코야끼 8알' },
          { id: expect.any(Number), name: '치즈 타코야끼' },
        ],
      });
    });

    it('잔여 스냅샷이 있는 상태에서 오픈 DB 함수가 실패하면 500, 상태·잔여 스냅샷 모두 그대로다(일부만 반영되지 않음)', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, sessionId } = await readySession();
      const leftover = sessions.addSessionMenu(sessionId, {
        menuId: null,
        name: '잔여 행',
        price: 1000,
      });
      sessions.openWithSnapshotError = new Error('delete (secret detail)');

      const res = await post('open', sessionId, bearer);

      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        openedAt: null,
      });
      expect(sessions.snapshotsOf(sessionId)).toEqual([leftover]);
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
        '오픈 DB 함수',
        () =>
          vi
            .spyOn(sessions, 'openWithSnapshot')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '메뉴 조회',
        () =>
          vi
            .spyOn(menus, 'findActiveByFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, breakIt) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, sessionId } = await readySession();
        breakIt();

        const res = await post('open', sessionId, bearer);

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
      },
    );
  });

  describe('POST /api/v1/sessions/:sessionId/close', () => {
    it('오픈하지 않은(preparing) 세션이면 409, 바꾸지 않는다', async () => {
      const { bearer, sessionId } = await readySession();

      const res = await post('close', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: { code: 'CONFLICT', message: '아직 오픈하지 않은 세션입니다.' },
      });
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        closedAt: null,
      });
    });

    it('지난 날짜의 open 세션도 닫을 수 있다', async () => {
      const { bearer, truckId } = await owner();
      const yesterday = sessions.seed({
        foodTruckId: truckId,
        sessionDate: YESTERDAY,
        status: 'open',
        openedAt: new Date('2026-12-08T02:00:00.000Z'),
      });

      const res = await post('close', yesterday.id, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: yesterday.id, status: 'closed' });
      expect(sessions.sessions.get(yesterday.id)).toMatchObject({
        status: 'closed',
        closedAt: NOW,
      });
    });

    it('확인 뒤 다른 요청이 먼저 종료하면(조건부 갱신 0행) 409', async () => {
      const { bearer, sessionId } = await readySession();
      await post('open', sessionId, bearer).expect(200);
      const markClosed = sessions.markClosed.bind(sessions);
      vi.spyOn(sessions, 'markClosed').mockImplementationOnce(
        async (id, at) => {
          await markClosed(id, at);
          return markClosed(id, at);
        },
      );

      const res = await post('close', sessionId, bearer);

      expect(res.status).toBe(409);
      expect(res.body.error.message).toBe('이미 영업이 종료된 세션입니다.');
    });

    it('종료 갱신 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, sessionId } = await readySession();
      await post('open', sessionId, bearer).expect(200);
      vi.spyOn(sessions, 'markClosed').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await post('close', sessionId, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
      expect(sessions.sessions.get(sessionId)?.status).toBe('open');
    });
  });

  describe.each(['open', 'close'] as const)('%s 공통', (action) => {
    it.each(INVALID_IDS)('sessionId 가 %j 이면 400', async (id) => {
      const { bearer } = await owner();

      const res = await post(action, id, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const res = await post(action, 1);

      expect(res.status).toBe(401);
      expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
    });

    it('다른 사장님 트럭의 세션이면 403 FORBIDDEN, 상태를 바꾸지 않는다', async () => {
      const { sessionId } = await readySession();
      const session = sessions.sessions.get(sessionId);
      if (session && action === 'close') {
        session.status = 'open';
      }
      const before = sessions.sessions.get(sessionId)?.status;
      const other = await login('code-2', 'kakao-other');

      const res = await post(action, sessionId, other);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        error: { code: 'FORBIDDEN', message: '내 영업 세션이 아닙니다.' },
      });
      expect(sessions.sessions.get(sessionId)?.status).toBe(before);
      expect(sessions.snapshotsOf(sessionId)).toEqual([]);
    });

    it('세션이 없으면 404 NOT_FOUND', async () => {
      const { bearer } = await owner();

      const res = await post(action, 999, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: '영업 세션을 찾을 수 없습니다.' },
      });
    });
  });

  it('Swagger 문서에 오픈·종료 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    for (const action of ['open', 'close']) {
      const op = res.body.paths[`/api/v1/sessions/{sessionId}/${action}`]?.post;
      expect(op).toBeDefined();
      expect(op.security).toEqual([{ bearer: [] }]);
      expect(op.tags).toEqual(['Sessions']);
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
    }
    const schemas = res.body.components.schemas;
    expect(
      Object.keys(schemas.OpenSessionResponseDto.properties).sort(),
    ).toEqual(['id', 'opened_at', 'share_url', 'status']);
    expect(
      Object.keys(schemas.CloseSessionResponseDto.properties).sort(),
    ).toEqual(['id', 'status']);
  });
});
