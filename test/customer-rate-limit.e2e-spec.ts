import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { CustomerRepository } from '../src/customer/customer.repository.js';
import { InMemoryCustomerRepository } from './support/customer-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

/** 이 파일에서 쓰는 낮은 제한(IP 당 1분 3회) */
const LIMIT = 3;

// ConfigModule.forRoot 는 AppModule 을 import 할 때 환경 변수를 읽고 검증한다.
// 그래서 import 보다 먼저(vi.hoisted) 낮은 제한을 넣는다. 이 파일 밖에는 영향을 주지 않게 afterAll 에서 되돌린다.
const originalLimit = vi.hoisted(() => {
  const original = process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE;
  process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE = '3';
  return original;
});

const NEARBY = '/api/v1/customer/food-trucks/nearby?lat=37.5&lng=127';
const DETAIL = '/api/v1/customer/food-trucks/no-such-truck';

const TOO_MANY_REQUESTS_BODY = {
  error: {
    code: 'TOO_MANY_REQUESTS',
    message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  },
};

async function createApp(trustProxyHops: number): Promise<INestApplication> {
  const sessions = new InMemorySessionsRepository();
  const foodTrucks = new InMemoryFoodTrucksRepository();
  const menus = new InMemoryMenusRepository();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(CustomerRepository)
    .useValue(new InMemoryCustomerRepository(sessions, foodTrucks, menus))
    .compile();

  const app = moduleRef.createNestApplication();
  setupApp(app, { trustProxyHops, swaggerEnabled: true });
  await app.init();
  return app;
}

function expectTooManyRequests(res: request.Response): void {
  expect(res.status).toBe(429);
  expect(res.body).toEqual(TOO_MANY_REQUESTS_BODY);
  const retryAfter = Number(res.headers['retry-after']);
  expect(Number.isInteger(retryAfter)).toBe(true);
  expect(retryAfter).toBeGreaterThanOrEqual(1);
  expect(retryAfter).toBeLessThanOrEqual(60);
}

describe('Customer rate limit (e2e)', () => {
  /** 프록시 한 대 뒤(TRUST_PROXY_HOPS=1, 운영 기본) */
  let behindProxy: INestApplication;
  /** 프록시 없음(TRUST_PROXY_HOPS=0): X-Forwarded-For 를 무시한다 */
  let direct: INestApplication;

  beforeAll(async () => {
    behindProxy = await createApp(1);
    direct = await createApp(0);
  });

  afterAll(async () => {
    await behindProxy.close();
    await direct.close();
    if (originalLimit === undefined) {
      delete process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE;
    } else {
      process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE = originalLimit;
    }
  });

  // behindProxy 에서는 테스트마다 다른 IP(X-Forwarded-For)를 써서 바구니가 섞이지 않게 한다.
  const nearbyFrom = (ip: string) =>
    request(behindProxy.getHttpServer()).get(NEARBY).set('X-Forwarded-For', ip);
  const detailFrom = (ip: string) =>
    request(behindProxy.getHttpServer()).get(DETAIL).set('X-Forwarded-For', ip);

  it(`같은 IP 의 ${LIMIT + 1}번째 요청은 429 TOO_MANY_REQUESTS + Retry-After 로 막는다`, async () => {
    for (let i = 1; i <= LIMIT; i += 1) {
      const res = await nearbyFrom('203.0.113.1');
      expect(res.status).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBe(String(LIMIT));
      expect(res.headers['x-ratelimit-remaining']).toBe(String(LIMIT - i));
    }

    expectTooManyRequests(await nearbyFrom('203.0.113.1'));
    // 막힌 동안에는 계속 429
    expectTooManyRequests(await nearbyFrom('203.0.113.1'));
  });

  it('nearby 와 상세(CUSTOMER-2)는 한 바구니로 센다', async () => {
    const ip = '203.0.113.2';
    expect((await nearbyFrom(ip)).status).toBe(200);
    expect((await detailFrom(ip)).status).toBe(404);
    expect((await nearbyFrom(ip)).status).toBe(200);

    expectTooManyRequests(await detailFrom(ip));
    expectTooManyRequests(await nearbyFrom(ip));
  });

  it('잘못된 요청(400)도 센다(검증 전에 가드가 먼저 돈다)', async () => {
    const ip = '203.0.113.3';
    const bad = () =>
      request(behindProxy.getHttpServer())
        .get('/api/v1/customer/food-trucks/nearby')
        .set('X-Forwarded-For', ip);
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await bad()).status).toBe(400);
    }

    expectTooManyRequests(await bad());
  });

  it('trust proxy 1: X-Forwarded-For 의 다른 IP 는 따로 센다', async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await nearbyFrom('203.0.113.4')).status).toBe(200);
    }
    expectTooManyRequests(await nearbyFrom('203.0.113.4'));

    expect((await nearbyFrom('203.0.113.5')).status).toBe(200);
  });

  it('trust proxy 1: 손님이 꾸민 왼쪽 주소는 무시하고 프록시가 붙인 마지막 주소로 센다', async () => {
    // 프록시는 실제 접속 주소(198.51.100.7)를 오른쪽 끝에 붙인다. 왼쪽은 손님이 마음대로 넣을 수 있다.
    for (let i = 0; i < LIMIT; i += 1) {
      const res = await nearbyFrom(`10.0.0.${i + 1}, 198.51.100.7`);
      expect(res.status).toBe(200);
    }

    expectTooManyRequests(await nearbyFrom('10.0.0.99, 198.51.100.7'));
  });

  it('TRUST_PROXY_HOPS=0 이면 X-Forwarded-For 를 무시하고 접속 주소로 센다', async () => {
    const fromDirect = (ip: string) =>
      request(direct.getHttpServer()).get(NEARBY).set('X-Forwarded-For', ip);
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await fromDirect(`203.0.113.${100 + i}`)).status).toBe(200);
    }

    expectTooManyRequests(await fromDirect('203.0.113.200'));
  });

  it('앱 인스턴스마다 저장소가 따로다(다른 앱에서 막힌 접속 주소도 새로 센다)', async () => {
    // direct 앱에서 접속 주소(127.0.0.1)가 막혀 있게 만든다.
    for (let i = 0; i < LIMIT + 1; i += 1) {
      await request(direct.getHttpServer()).get(NEARBY);
    }
    expectTooManyRequests(await request(direct.getHttpServer()).get(NEARBY));

    // behindProxy 앱에 X-Forwarded-For 없이 보내면 같은 접속 주소지만 바구니는 별개다.
    const res = await request(behindProxy.getHttpServer()).get(NEARBY);
    expect(res.status).toBe(200);
  });

  it('사장님 API·헬스 체크는 제한하지 않는다', async () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < LIMIT * 3; i += 1) {
      const owner = await request(behindProxy.getHttpServer())
        .get('/api/v1/food-trucks/me')
        .set('X-Forwarded-For', ip);
      expect(owner.status).toBe(401);
      expect(owner.headers['x-ratelimit-limit']).toBeUndefined();

      const health = await request(behindProxy.getHttpServer())
        .get('/api/v1/health')
        .set('X-Forwarded-For', ip);
      expect(health.status).toBe(200);
    }

    // 같은 IP 의 손님 API 는 그대로 처음부터 센다.
    expect((await nearbyFrom(ip)).status).toBe(200);
  });

  it('Swagger 문서의 손님 두 엔드포인트에 429 응답이 있다', async () => {
    const res = await request(behindProxy.getHttpServer()).get(
      '/api/docs-json',
    );
    const paths = res.body.paths as Record<
      string,
      { get: { responses: Record<string, unknown> } }
    >;

    for (const path of [
      '/api/v1/customer/food-trucks/nearby',
      '/api/v1/customer/food-trucks/{shareSlug}',
    ]) {
      expect(paths[path]?.get.responses).toHaveProperty('429');
    }
  });
});
