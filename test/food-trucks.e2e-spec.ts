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
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';

const badRequestBody = {
  error: { code: 'BAD_REQUEST', message: expect.any(String) },
};

describe('FoodTrucks (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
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

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(FoodTrucksRepository)
      .useValue(foodTrucks)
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
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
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
