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
    setupApp(app, { swaggerEnabled: true });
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
        description: null,
        share_url: expect.any(String),
      });
      expect(Object.keys(res.body).sort()).toEqual([
        'description',
        'id',
        'name',
        'share_url',
      ]);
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

    it('소개글을 앞뒤 공백을 제거해 저장하고 응답한다', async () => {
      const bearer = await login();

      const res = await register(
        { name: '붕어빵 트럭', description: '  팥이 꽉 찬 붕어빵  ' },
        bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body.description).toBe('팥이 꽉 찬 붕어빵');
      expect(
        foodTrucks.foodTrucks.get(res.body.id as number)?.description,
      ).toBe('팥이 꽉 찬 붕어빵');
    });

    it.each<[string, unknown]>([
      ['null', null],
      ['빈 문자열', ''],
      ['공백만', '   '],
    ])('소개글이 %s 이면 null 로 저장한다', async (_label, description) => {
      const bearer = await login();

      const res = await register({ name: '트럭', description }, bearer);

      expect(res.status).toBe(201);
      expect(res.body.description).toBeNull();
      expect(
        foodTrucks.foodTrucks.get(res.body.id as number)?.description,
      ).toBeNull();
    });

    it('200자 소개글은 받는다', async () => {
      const bearer = await login();

      const res = await register(
        { name: '트럭', description: '가'.repeat(200) },
        bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body.description).toHaveLength(200);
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
      ['소개글 201자', { name: '트럭', description: '가'.repeat(201) }],
      ['소개글 숫자', { name: '트럭', description: 123 }],
      ['소개글 배열', { name: '트럭', description: ['소개'] }],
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
        description: null,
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
        'description',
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

  describe('PUT /api/v1/food-trucks/:foodTruckId', () => {
    function update(path: string, body: unknown, authorization?: string) {
      const req = request(app.getHttpServer())
        .put(`/api/v1/food-trucks/${path}`)
        .send(body as object);
      return authorization === undefined
        ? req
        : req.set('Authorization', authorization);
    }

    async function loginWithTruck(code = 'code-1', providerId = 'kakao-owner') {
      const bearer = await login(code, providerId);
      const res = await register(
        { name: '타코야끼 달인', description: '예전 소개' },
        bearer,
      ).expect(201);
      return {
        bearer,
        id: res.body.id as number,
        shareUrl: res.body.share_url as string,
      };
    }

    it('200 으로 이름·소개글을 바꾸고(앞뒤 공백 제거) DB 에 반영한다. share_url 은 그대로', async () => {
      const { bearer, id, shareUrl } = await loginWithTruck();
      const slug = foodTrucks.foodTrucks.get(id)?.shareSlug;

      const res = await update(
        String(id),
        { name: '  타코야끼 명인  ', description: '  새 소개글  ' },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id,
        name: '타코야끼 명인',
        description: '새 소개글',
        share_url: shareUrl,
      });
      const saved = foodTrucks.foodTrucks.get(id);
      expect(saved?.name).toBe('타코야끼 명인');
      expect(saved?.description).toBe('새 소개글');
      expect(saved?.shareSlug).toBe(slug);
      expect(foodTrucks.foodTrucks.size).toBe(1);

      // 내 트럭 조회(FOOD-TRUCK-1)에도 반영된다.
      const mine = await getMine(bearer).expect(200);
      expect(mine.body).toMatchObject({
        name: '타코야끼 명인',
        description: '새 소개글',
        share_url: shareUrl,
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ['생략', {}],
      ['null', { description: null }],
      ['빈 문자열', { description: '' }],
      ['공백만', { description: '   ' }],
    ])(
      '소개글을 %s 로 보내면 null 로 저장한다(PUT: 생략도 지움)',
      async (_label, extra) => {
        const { bearer, id } = await loginWithTruck();

        const res = await update(
          String(id),
          { name: '타코야끼 달인', ...extra },
          bearer,
        );

        expect(res.status).toBe(200);
        expect(res.body.description).toBeNull();
        expect(foodTrucks.foodTrucks.get(id)?.description).toBeNull();
      },
    );

    it('30자 이름·200자 소개글은 받는다', async () => {
      const { bearer, id } = await loginWithTruck();

      const res = await update(
        String(id),
        { name: '가'.repeat(30), description: '나'.repeat(200) },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body.name).toHaveLength(30);
      expect(res.body.description).toHaveLength(200);
    });

    it('본문의 share_slug·owner_id 는 무시한다(공유 주소·소유자는 바뀌지 않음)', async () => {
      const { bearer, id, shareUrl } = await loginWithTruck();
      const before = foodTrucks.foodTrucks.get(id);

      const res = await update(
        String(id),
        { name: '새 이름', share_slug: 'hijacked00', owner_id: 999 },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body.share_url).toBe(shareUrl);
      const after = foodTrucks.foodTrucks.get(id);
      expect(after?.shareSlug).toBe(before?.shareSlug);
      expect(after?.ownerId).toBe(before?.ownerId);
    });

    it('다른 사장님의 트럭이면 403 FORBIDDEN, 바뀌지 않는다', async () => {
      const { id } = await loginWithTruck('code-a', 'owner-a');
      const other = await login('code-b', 'owner-b');

      const res = await update(String(id), { name: '뺏은 이름' }, other);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        error: { code: 'FORBIDDEN', message: expect.any(String) },
      });
      expect(foodTrucks.foodTrucks.get(id)?.name).toBe('타코야끼 달인');
      expect(foodTrucks.foodTrucks.get(id)?.description).toBe('예전 소개');
    });

    it('트럭이 없으면 404 NOT_FOUND', async () => {
      const { bearer, id } = await loginWithTruck();

      const res = await update(String(id + 100), { name: '새 이름' }, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: expect.any(String) },
      });
    });

    it('Authorization 헤더가 없으면 401, 바뀌지 않는다', async () => {
      const { id } = await loginWithTruck();

      const res = await update(String(id), { name: '새 이름' });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: expect.any(String) },
      });
      expect(foodTrucks.foodTrucks.get(id)?.name).toBe('타코야끼 달인');
    });

    it.each<[string, unknown]>([
      ['name 없음', { description: '소개' }],
      ['name 빈 문자열', { name: '' }],
      ['name 공백만', { name: '   ' }],
      ['name 31자', { name: '가'.repeat(31) }],
      ['name 숫자', { name: 123 }],
      ['name null', { name: null }],
      ['소개글 201자', { name: '트럭', description: '가'.repeat(201) }],
      [
        '공백 제거 전 201자를 넘어도 제거 후 201자',
        { name: '트럭', description: ` ${'가'.repeat(201)} ` },
      ],
      ['소개글 숫자', { name: '트럭', description: 123 }],
      ['소개글 boolean', { name: '트럭', description: false }],
      ['소개글 객체', { name: '트럭', description: { text: '소개' } }],
    ])('%s 이면 400 BAD_REQUEST, 바뀌지 않는다', async (_label, body) => {
      const { bearer, id } = await loginWithTruck();

      const res = await update(String(id), body, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(badRequestBody);
      expect(foodTrucks.foodTrucks.get(id)?.name).toBe('타코야끼 달인');
      expect(foodTrucks.foodTrucks.get(id)?.description).toBe('예전 소개');
    });

    it.each(['abc', '0', '01', '-1', '1.0', '1e3', '+1', '%201', '1%20'])(
      'foodTruckId 가 %s 이면 400 BAD_REQUEST',
      async (path) => {
        const bearer = await login();

        const res = await update(path, { name: '새 이름' }, bearer);

        expect(res.status).toBe(400);
        expect(res.body).toEqual(badRequestBody);
      },
    );

    it('본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다', async () => {
      const { id } = await loginWithTruck('code-a', 'owner-a');
      const other = await login('code-b', 'owner-b');

      const forbidden = await update(String(id), { name: '' }, other);
      const missing = await update(String(id + 100), { name: '' }, other);

      expect(forbidden.status).toBe(400);
      expect(missing.status).toBe(400);
    });

    it('저장 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, id } = await loginWithTruck();
      vi.spyOn(foodTrucks, 'update').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await update(String(id), { name: '새 이름' }, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'INTERNAL_SERVER_ERROR', message: expect.any(String) },
      });
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  it('Swagger 문서에 PUT /api/v1/food-trucks/{foodTruckId} 가 Bearer 인증·200·400·401·403·404·500 으로 있고 description 은 nullable', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const operation = res.body.paths['/api/v1/food-trucks/{foodTruckId}']?.put;
    expect(operation).toBeDefined();
    expect(operation.security).toEqual([{ bearer: [] }]);
    expect(operation.tags).toEqual(['FoodTrucks']);
    expect(Object.keys(operation.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '500',
    ]);
    const response = res.body.components.schemas.FoodTruckResponseDto;
    expect(response.required).toEqual(
      expect.arrayContaining(['id', 'name', 'description', 'share_url']),
    );
    expect(response.properties.description).toMatchObject({
      type: 'string',
      nullable: true,
    });
    const body = res.body.components.schemas.UpdateFoodTruckRequestDto;
    expect(body.required).toEqual(['name']);
    expect(body.properties.description).toMatchObject({
      type: 'string',
      nullable: true,
      maxLength: 200,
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
