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

const BODY = {
  latitude: 37.123456789,
  longitude: 127.1234567,
  location_label: '  행복아파트 정문 앞  ',
  open_time: '11:00',
  close_time: '20:00',
};

describe('Session location (e2e)', () => {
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

  /** 오늘 세션(STORE-SESSION-1)을 만들어 id 를 돌려준다. */
  async function todaySession(truckId: number, bearer: string) {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
    return res.body.id as number;
  }

  /** LOCATION-2 로 장소를 추가해 id 를 돌려준다. */
  async function addLocation(truckId: number, bearer: string, name = '정문') {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/food-trucks/${truckId}/locations`)
      .set('Authorization', bearer)
      .send({
        name,
        address: '행복아파트 정문 앞',
        latitude: 1,
        longitude: 2,
      })
      .expect(201);
    return res.body.id as number;
  }

  function put(
    sessionId: number | string,
    body: unknown,
    authorization?: string,
  ) {
    const req = request(app.getHttpServer())
      .put(`/api/v1/sessions/${seg(sessionId)}/location`)
      .send(body as object);
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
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

  describe('PUT /api/v1/sessions/:sessionId/location', () => {
    it('내 장소로 위치를 설정하면 200 으로 명세의 키만 돌려주고, 본문 좌표·이름을 저장한다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      const locationId = await addLocation(truckId, bearer);

      const res = await put(
        sessionId,
        { ...BODY, location_id: locationId },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        session_id: sessionId,
        location_label: '행복아파트 정문 앞',
        latitude: 37.1234568,
        longitude: 127.1234567,
        open_time: '11:00',
        close_time: '20:00',
      });
      expect(Object.keys(res.body).sort()).toEqual([
        'close_time',
        'latitude',
        'location_label',
        'longitude',
        'open_time',
        'session_id',
      ]);
      // 장소의 좌표(1, 2)로 덮지 않는다.
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        locationId,
        locationLabel: '행복아파트 정문 앞',
        latitude: 37.1234568,
        longitude: 127.1234567,
        openTime: '11:00:00',
        closeTime: '20:00:00',
      });
    });

    it('설정한 location_label 이 STORE-SESSION-1·FOOD-TRUCK-1 에 보인다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      await put(sessionId, BODY, bearer).expect(200);

      const today = await request(app.getHttpServer())
        .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
        .set('Authorization', bearer)
        .expect(200);
      const mine = await request(app.getHttpServer())
        .get('/api/v1/food-trucks/me')
        .set('Authorization', bearer)
        .expect(200);

      expect(today.body).toMatchObject({
        id: sessionId,
        location_label: '행복아파트 정문 앞',
      });
      expect(mine.body.today_session).toMatchObject({
        location_label: '행복아파트 정문 앞',
      });
    });

    it('설정한 영업 시간이 STORE-SESSION-1 에 HH:mm 으로 보이고, 비우면 null 이다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      const getToday = () =>
        request(app.getHttpServer())
          .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
          .set('Authorization', bearer)
          .expect(200);

      const before = await getToday();
      await put(sessionId, BODY, bearer).expect(200);
      const set = await getToday();
      await put(
        sessionId,
        { ...BODY, open_time: null, close_time: null },
        bearer,
      ).expect(200);
      const cleared = await getToday();

      expect(before.body).toMatchObject({ open_time: null, close_time: null });
      expect(set.body).toMatchObject({
        id: sessionId,
        open_time: '11:00',
        close_time: '20:00',
      });
      expect(cleared.body).toMatchObject({ open_time: null, close_time: null });
    });

    it('location_id 를 생략하면 지정 장소 없이(null) 직접 입력 위치로 저장한다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);

      const res = await put(sessionId, BODY, bearer);

      expect(res.status).toBe(200);
      expect(sessions.sessions.get(sessionId)?.locationId).toBeNull();
    });

    it('location_id 가 null 이면 이전에 고른 장소를 비운다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      const locationId = await addLocation(truckId, bearer);
      await put(sessionId, { ...BODY, location_id: locationId }, bearer).expect(
        200,
      );

      const res = await put(sessionId, { ...BODY, location_id: null }, bearer);

      expect(res.status).toBe(200);
      expect(sessions.sessions.get(sessionId)?.locationId).toBeNull();
    });

    it('시간을 생략하면 기존 값을 유지하고, null 이면 비운다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      await put(sessionId, BODY, bearer).expect(200);

      const kept = await put(
        sessionId,
        { latitude: 1, longitude: 2, location_label: '옮긴 곳' },
        bearer,
      );
      const cleared = await put(
        sessionId,
        { ...BODY, open_time: null, close_time: null },
        bearer,
      );

      expect(kept.status).toBe(200);
      expect(kept.body).toMatchObject({
        location_label: '옮긴 곳',
        open_time: '11:00',
        close_time: '20:00',
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body).toMatchObject({ open_time: null, close_time: null });
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        openTime: null,
        closeTime: null,
      });
    });

    it('종료 시간이 시작보다 일러도(자정 넘는 영업) 200', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);

      const res = await put(
        sessionId,
        { ...BODY, open_time: '18:00', close_time: '02:00' },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        open_time: '18:00',
        close_time: '02:00',
      });
    });

    it('open 세션도 위치를 바꿀 수 있다(영업 중 이동)', async () => {
      const { bearer, truckId } = await owner();
      const session = sessions.seed({
        foodTruckId: truckId,
        sessionDate: TODAY,
        status: 'open',
        locationLabel: '처음 자리',
        latitude: 1,
        longitude: 2,
        openedAt: NOW,
      });

      const res = await put(session.id, BODY, bearer);

      expect(res.status).toBe(200);
      expect(sessions.sessions.get(session.id)).toMatchObject({
        status: 'open',
        locationLabel: '행복아파트 정문 앞',
      });
    });

    it('closed 세션이면 409 CONFLICT, 값을 바꾸지 않는다', async () => {
      const { bearer, truckId } = await owner();
      const session = sessions.seed({
        foodTruckId: truckId,
        sessionDate: TODAY,
        status: 'closed',
        locationLabel: '그날 자리',
      });

      const res = await put(session.id, BODY, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('CONFLICT'));
      expect(sessions.sessions.get(session.id)?.locationLabel).toBe(
        '그날 자리',
      );
    });

    it('확인한 뒤 다른 요청이 세션을 종료하면(갱신 0행) 409 CONFLICT', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      sessions.beforeUpdateLocation = () => {
        const session = sessions.sessions.get(sessionId);
        if (session) {
          session.status = 'closed';
        }
      };

      const res = await put(sessionId, BODY, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('CONFLICT'));
      expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
    });

    it('확인한 뒤 다른 요청이 장소를 지우면(FK 위반) 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);
      const locationId = await addLocation(truckId, bearer);
      sessions.beforeUpdateLocation = () => {
        locations.locations.delete(locationId);
      };

      const res = await put(
        sessionId,
        { ...BODY, location_id: locationId },
        bearer,
      );

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
    });

    it('whitelist 밖 필드는 무시한다(상태를 바꾸지 않는다)', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);

      const res = await put(
        sessionId,
        { ...BODY, status: 'closed', food_truck_id: 999, extra: 'x' },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(sessions.sessions.get(sessionId)).toMatchObject({
        status: 'preparing',
        foodTruckId: truckId,
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ['latitude 범위 밖', { latitude: 90.0001 }],
      ['latitude 누락', { latitude: undefined }],
      ['latitude 문자열', { latitude: '37.1' }],
      ['longitude 범위 밖', { longitude: -180.0001 }],
      ['longitude 누락', { longitude: undefined }],
      ['location_label 누락', { location_label: undefined }],
      ['location_label 공백만', { location_label: '   ' }],
      ['location_label 101자', { location_label: '가'.repeat(101) }],
      ['open_time 24:00', { open_time: '24:00' }],
      ['open_time 9:00', { open_time: '9:00' }],
      ['close_time 12:60', { close_time: '12:60' }],
      ['location_id 0', { location_id: 0 }],
      ['location_id 문자열', { location_id: '1' }],
    ])(
      '%s 이면 400 BAD_REQUEST, 값을 바꾸지 않는다',
      async (_label, override) => {
        const { bearer, truckId } = await owner();
        const sessionId = await todaySession(truckId, bearer);

        const res = await put(sessionId, { ...BODY, ...override }, bearer);

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
      },
    );

    it('본문 검증(400)이 소유자 확인(403·404)보다 먼저다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const sessionId = await todaySession(a.truckId, a.bearer);
      const invalid = { ...BODY, latitude: 100 };

      const forbidden = await put(sessionId, invalid, b.bearer);
      const missing = await put(sessionId + 100, invalid, a.bearer);

      expect(forbidden.status).toBe(400);
      expect(missing.status).toBe(400);
    });

    it.each(INVALID_IDS)(
      ':sessionId 가 %s 이면 400 BAD_REQUEST',
      async (sessionId) => {
        const { bearer } = await owner();

        const res = await put(sessionId, BODY, bearer);

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      },
    );

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const res = await put(1, BODY);

      expect(res.status).toBe(401);
      expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
    });

    it('다른 사장님 트럭의 세션이면 403 FORBIDDEN, 값을 바꾸지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const sessionId = await todaySession(a.truckId, a.bearer);

      const res = await put(sessionId, BODY, b.bearer);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        error: { code: 'FORBIDDEN', message: '내 영업 세션이 아닙니다.' },
      });
      expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
    });

    it('세션이 없으면 404 NOT_FOUND', async () => {
      const { bearer } = await owner();

      const res = await put(999, BODY, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: '영업 세션을 찾을 수 없습니다.' },
      });
    });

    it('location_id 의 장소가 없으면 404 NOT_FOUND, 값을 바꾸지 않는다', async () => {
      const { bearer, truckId } = await owner();
      const sessionId = await todaySession(truckId, bearer);

      const res = await put(sessionId, { ...BODY, location_id: 999 }, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: '장소를 찾을 수 없습니다.' },
      });
      expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
    });

    it('location_id 가 다른 트럭의 장소면 404 NOT_FOUND, 값을 바꾸지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const sessionId = await todaySession(a.truckId, a.bearer);
      const othersLocation = await addLocation(b.truckId, b.bearer);

      const res = await put(
        sessionId,
        { ...BODY, location_id: othersLocation },
        a.bearer,
      );

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(sessions.sessions.get(sessionId)?.locationLabel).toBeNull();
    });

    it.each<[string, () => void]>([
      [
        '세션 조회',
        () =>
          vi
            .spyOn(sessions, 'findById')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '장소 조회',
        () =>
          vi
            .spyOn(locations, 'findInFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '세션 갱신',
        () =>
          vi
            .spyOn(sessions, 'updateLocation')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, breakIt) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, truckId } = await owner();
        const sessionId = await todaySession(truckId, bearer);
        const locationId = await addLocation(truckId, bearer);
        breakIt();

        const res = await put(
          sessionId,
          { ...BODY, location_id: locationId },
          bearer,
        );

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
      },
    );
  });

  it('Swagger 문서에 세션 위치 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op = res.body.paths['/api/v1/sessions/{sessionId}/location']?.put;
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
    const requestSchema = schemas.UpdateSessionLocationRequestDto;
    expect(Object.keys(requestSchema.properties).sort()).toEqual([
      'close_time',
      'latitude',
      'location_id',
      'location_label',
      'longitude',
      'open_time',
    ]);
    expect(
      [...(requestSchema.required as string[])].sort((a, b) =>
        a.localeCompare(b),
      ),
    ).toEqual(['latitude', 'location_label', 'longitude']);
    expect(requestSchema.properties.open_time).toMatchObject({
      type: 'string',
      nullable: true,
    });
    expect(
      Object.keys(schemas.SessionLocationResponseDto.properties).sort(),
    ).toEqual([
      'close_time',
      'latitude',
      'location_label',
      'longitude',
      'open_time',
      'session_id',
    ]);
  });
});
