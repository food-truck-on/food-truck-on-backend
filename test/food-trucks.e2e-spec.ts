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
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';

const badRequestBody = {
  error: { code: 'BAD_REQUEST', message: expect.any(String) },
};

describe('FoodTrucks (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;
  /** 테스트 env(vitest.config.e2e.ts) 의 OAUTH_REDIRECT_URI origin */
  const frontOrigin = new URL(process.env.OAUTH_REDIRECT_URI as string).origin;

  async function login(code = 'code-1', providerId = 'kakao-owner') {
    oauth.kakao.profiles.set(code, { providerId, nickname: '사장님' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: code })
      .expect(200);
    return `Bearer ${res.body.access_token as string}`;
  }

  function register(body: unknown, authorization?: string) {
    const req = request(app.getHttpServer())
      .post('/api/v1/food-trucks')
      .send(body as object);
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  function getMine(authorization?: string) {
    const req = request(app.getHttpServer()).get('/api/v1/food-trucks/me');
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    // 실제 저장소처럼 preparing 세션의 메뉴 수를 판매 중 메뉴 수로 센다.
    foodTrucks.linkMenus(menus);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(FoodTrucksRepository)
      .useValue(foodTrucks)
      .overrideProvider(MenusRepository)
      .useValue(menus)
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
    users.users.clear();
    foodTrucks.clear();
    menus.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('POST /api/v1/food-trucks', () => {
    it('201 로 id·name·share_url 을 돌려주고, share_url 은 프론트 origin + /t/{slug}', async () => {
      const bearer = await login();

      const res = await register({ name: '타코야끼 달인' }, bearer);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        name: '타코야끼 달인',
        share_url: expect.any(String),
      });
      expect(Object.keys(res.body).sort()).toEqual(['id', 'name', 'share_url']);
      const shareUrl = res.body.share_url as string;
      const prefix = `${frontOrigin}/t/`;
      expect(shareUrl.startsWith(prefix)).toBe(true);
      const slug = shareUrl.slice(prefix.length);
      expect(slug).toMatch(/^[a-z0-9]{10}$/);
      const saved = foodTrucks.foodTrucks.get(res.body.id as number);
      expect(saved?.shareSlug).toBe(slug);
    });

    it('이름의 앞뒤 공백을 제거해 저장하고 응답한다', async () => {
      const bearer = await login();

      const res = await register({ name: '  붕어빵 트럭  ' }, bearer);

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('붕어빵 트럭');
      expect(foodTrucks.foodTrucks.get(res.body.id as number)?.name).toBe(
        '붕어빵 트럭',
      );
    });

    it('30자 이름은 받는다', async () => {
      const bearer = await login();

      const res = await register({ name: '가'.repeat(30) }, bearer);

      expect(res.status).toBe(201);
    });

    it('이미 트럭이 있으면 409 CONFLICT, 트럭은 하나로 남는다', async () => {
      const bearer = await login();
      await register({ name: '첫 트럭' }, bearer).expect(201);

      const res = await register({ name: '두 번째 트럭' }, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: { code: 'CONFLICT', message: expect.any(String) },
      });
      expect(foodTrucks.foodTrucks.size).toBe(1);
    });

    it('다른 사장님은 각자 트럭을 등록할 수 있다', async () => {
      const a = await login('code-a', 'owner-a');
      const b = await login('code-b', 'owner-b');

      await register({ name: 'A 트럭' }, a).expect(201);
      await register({ name: 'B 트럭' }, b).expect(201);

      expect(foodTrucks.foodTrucks.size).toBe(2);
    });

    it.each<[string, unknown]>([
      ['name 없음', {}],
      ['빈 문자열', { name: '' }],
      ['공백만', { name: '   ' }],
      ['31자', { name: '가'.repeat(31) }],
      ['공백 제거 후 31자', { name: ` ${'가'.repeat(31)} ` }],
      ['숫자 타입', { name: 123 }],
      ['null', { name: null }],
      ['배열', { name: ['타코'] }],
    ])('%s 이면 400 BAD_REQUEST', async (_label, body) => {
      const bearer = await login();

      const res = await register(body, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(badRequestBody);
      expect(foodTrucks.foodTrucks.size).toBe(0);
    });

    it('Authorization 헤더가 없으면 401', async () => {
      const res = await register({ name: '타코야끼 달인' });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: expect.any(String) },
      });
      expect(foodTrucks.foodTrucks.size).toBe(0);
    });

    it('저장 중 DB 오류면 500 INTERNAL_SERVER_ERROR 공통 형식', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const bearer = await login();
      vi.spyOn(foodTrucks, 'create').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await register({ name: '트럭' }, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'INTERNAL_SERVER_ERROR', message: expect.any(String) },
      });
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  describe('GET /api/v1/food-trucks/me', () => {
    /** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
    const now = new Date('2026-12-08T15:30:00.000Z');
    const today = '2026-12-09';
    const yesterday = '2026-12-08';

    beforeEach(() => {
      // Date 만 고정한다(타이머는 실제로 두어 HTTP 요청이 멈추지 않게 한다).
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(now);
    });

    async function loginWithTruck(code = 'code-1', providerId = 'kakao-owner') {
      const bearer = await login(code, providerId);
      const res = await register({ name: '타코야끼 달인' }, bearer).expect(201);
      return {
        bearer,
        id: res.body.id as number,
        shareUrl: res.body.share_url as string,
      };
    }

    it('트럭이 없으면 404 NOT_FOUND 공통 형식', async () => {
      const bearer = await login();

      const res = await getMine(bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: expect.any(String) },
      });
    });

    it('트럭만 있고 오늘 세션이 없으면 200, today_session 은 null', async () => {
      const { bearer, id, shareUrl } = await loginWithTruck();

      const res = await getMine(bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id,
        name: '타코야끼 달인',
        share_url: shareUrl,
        today_session: null,
      });
      expect(shareUrl.startsWith(`${frontOrigin}/t/`)).toBe(true);
    });

    it('오늘(KST) 세션이 있으면 상태·위치·메뉴 수를 돌려준다', async () => {
      const { bearer, id } = await loginWithTruck();
      foodTrucks.addSession(id, today, {
        status: 'open',
        locationLabel: '행복아파트 정문 앞',
        menuCount: 3,
      });

      const res = await getMine(bearer);

      expect(res.status).toBe(200);
      expect(res.body.today_session).toEqual({
        status: 'open',
        location_label: '행복아파트 정문 앞',
        menu_count: 3,
      });
      expect(Object.keys(res.body).sort()).toEqual([
        'id',
        'name',
        'share_url',
        'today_session',
      ]);
    });

    it('위치를 정하지 않은 오늘 세션은 location_label 이 null', async () => {
      const { bearer, id } = await loginWithTruck();
      foodTrucks.addSession(id, today, {
        status: 'preparing',
        locationLabel: null,
        menuCount: 0,
      });

      const res = await getMine(bearer);

      expect(res.status).toBe(200);
      expect(res.body.today_session).toEqual({
        status: 'preparing',
        location_label: null,
        menu_count: 0,
      });
    });

    it('preparing 세션의 menu_count 는 트럭의 판매 중 메뉴 수다(비활성 제외)', async () => {
      const { bearer, id } = await loginWithTruck();
      await menus.create({
        foodTruckId: id,
        name: '타코야끼 8알',
        price: 5000,
      });
      await menus.create({
        foodTruckId: id,
        name: '치즈 타코야끼',
        price: 6000,
      });
      const off = await menus.create({
        foodTruckId: id,
        name: '판매 중지',
        price: 1000,
      });
      menus.set(off.id, { isActive: false });
      foodTrucks.addSession(id, today, {
        status: 'preparing',
        locationLabel: null,
        // 스냅샷 수(준비 중에는 쓰지 않는다)
        menuCount: 9,
      });

      const res = await getMine(bearer);

      expect(res.status).toBe(200);
      expect(res.body.today_session).toEqual({
        status: 'preparing',
        location_label: null,
        menu_count: 2,
      });
    });

    it.each<['open' | 'closed']>([['open'], ['closed']])(
      '%s 세션의 menu_count 는 지금 메뉴가 아니라 세션 메뉴 스냅샷 수다',
      async (status) => {
        const { bearer, id } = await loginWithTruck();
        await menus.create({ foodTruckId: id, name: '지금 메뉴', price: 5000 });
        foodTrucks.addSession(id, today, {
          status,
          locationLabel: '행복아파트 정문 앞',
          menuCount: 3,
        });

        const res = await getMine(bearer);

        expect(res.status).toBe(200);
        expect(res.body.today_session.menu_count).toBe(3);
      },
    );

    it('어제(KST) 세션만 있으면 today_session 은 null', async () => {
      const { bearer, id } = await loginWithTruck();
      foodTrucks.addSession(id, yesterday, {
        status: 'closed',
        locationLabel: '어제 장소',
        menuCount: 5,
      });

      const res = await getMine(bearer);

      expect(res.status).toBe(200);
      expect(res.body.today_session).toBeNull();
    });

    it('다른 사장님의 트럭·세션은 보이지 않는다', async () => {
      const other = await loginWithTruck('code-a', 'owner-a');
      foodTrucks.addSession(other.id, today, {
        status: 'open',
        locationLabel: '남의 장소',
        menuCount: 2,
      });
      const bearer = await login('code-b', 'owner-b');

      const res = await getMine(bearer);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('Authorization 헤더가 없으면 401', async () => {
      const res = await getMine();

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: expect.any(String) },
      });
    });

    it('세션 조회 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer } = await loginWithTruck();
      vi.spyOn(foodTrucks, 'findTodaySession').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await getMine(bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'INTERNAL_SERVER_ERROR', message: expect.any(String) },
      });
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  it('Swagger 문서에 GET /api/v1/food-trucks/me 가 Bearer 인증·200·401·404·500 으로 있고 today_session 은 nullable', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const operation = res.body.paths['/api/v1/food-trucks/me']?.get;
    expect(operation).toBeDefined();
    expect(operation.security).toEqual([{ bearer: [] }]);
    expect(operation.tags).toEqual(['FoodTrucks']);
    expect(Object.keys(operation.responses).sort()).toEqual([
      '200',
      '401',
      '404',
      '500',
    ]);
    const schema = res.body.components.schemas.MyFoodTruckResponseDto;
    expect(schema.required).toEqual(
      expect.arrayContaining(['id', 'name', 'share_url', 'today_session']),
    );
    expect(schema.properties.today_session).toMatchObject({
      nullable: true,
      allOf: [{ $ref: '#/components/schemas/TodaySessionDto' }],
    });
    const sessionSchema = res.body.components.schemas.TodaySessionDto;
    expect(sessionSchema.properties.location_label).toMatchObject({
      type: 'string',
      nullable: true,
    });
  });

  it('Swagger 문서에 POST /api/v1/food-trucks 가 Bearer 인증·201·400·401·409·500 으로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const operation = res.body.paths['/api/v1/food-trucks']?.post;
    expect(operation).toBeDefined();
    expect(operation.security).toEqual([{ bearer: [] }]);
    expect(operation.tags).toEqual(['FoodTrucks']);
    expect(Object.keys(operation.responses).sort()).toEqual([
      '201',
      '400',
      '401',
      '409',
      '500',
    ]);
  });
});
