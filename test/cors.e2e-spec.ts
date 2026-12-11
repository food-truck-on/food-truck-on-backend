import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { CORS_METHODS, setupApp } from '../src/app.setup.js';
import { CustomerRepository } from '../src/customer/customer.repository.js';
import { InMemoryCustomerRepository } from './support/customer-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

/** 이 파일에서 쓰는 낮은 손님 API 제한(IP 당 1분 2회). 429 응답에도 CORS 헤더가 붙는지 본다. */
const LIMIT = 2;

// ConfigModule.forRoot 는 AppModule 을 import 할 때 환경 변수를 읽고 검증하므로 import 보다 먼저 넣는다.
// 이 파일 밖에는 영향을 주지 않게 afterAll 에서 되돌린다(customer-rate-limit.e2e-spec.ts 와 같은 방식).
const originalLimit = vi.hoisted(() => {
  const original = process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE;
  process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE = '2';
  return original;
});

const NEARBY = '/api/v1/customer/food-trucks/nearby?lat=37.5&lng=127';
const EXPOSED_HEADERS =
  'Retry-After,X-RateLimit-Limit,X-RateLimit-Remaining,X-RateLimit-Reset';

const ALLOWED_ORIGIN = 'https://food-truck-on.example';
const OTHER_ALLOWED_ORIGIN = 'http://localhost:5173';
const DISALLOWED_ORIGIN = 'https://evil.example';

describe('CORS (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const sessions = new InMemorySessionsRepository();
    const foodTrucks = new InMemoryFoodTrucksRepository();
    const menus = new InMemoryMenusRepository();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CustomerRepository)
      .useValue(new InMemoryCustomerRepository(sessions, foodTrucks, menus))
      .compile();

    app = moduleFixture.createNestApplication();
    // 프록시 없음(0): 요청 수 제한을 소켓 주소로 센다.
    setupApp(app, {
      trustProxyHops: 0,
      corsOrigins: [ALLOWED_ORIGIN, OTHER_ALLOWED_ORIGIN],
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalLimit === undefined) {
      delete process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE;
    } else {
      process.env.CUSTOMER_RATE_LIMIT_PER_MINUTE = originalLimit;
    }
  });

  it('허용 출처의 preflight(OPTIONS) 는 prefix 경로에서도 204 와 CORS 헤더로 답한다', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-methods']).toBe(
      'GET,POST,PUT,PATCH,DELETE',
    );
    const allowedHeaders = String(
      res.headers['access-control-allow-headers'],
    ).toLowerCase();
    expect(allowedHeaders).toContain('authorization');
    expect(allowedHeaders).toContain('content-type');
    expect(res.headers['access-control-max-age']).toBe('600');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('허용 출처의 PATCH preflight(장소 고정 토글) 는 204 와 PATCH 를 허용 메서드로 답한다', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/food-trucks/1/locations/1/favorite')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    const allowedMethods = String(res.headers['access-control-allow-methods'])
      .split(',')
      .map((method) => method.trim());
    expect(allowedMethods).toContain('PATCH');
  });

  it('컨트롤러 라우트가 쓰는 HTTP 메서드는 모두 CORS 허용 메서드에 들어 있다', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const httpMethods = [
      'get',
      'post',
      'put',
      'patch',
      'delete',
      'options',
      'head',
      'trace',
    ] as const;

    const usedMethods = new Set<string>();
    const missing: string[] = [];
    for (const [path, pathItem] of Object.entries(document.paths)) {
      for (const method of httpMethods) {
        if (pathItem[method] === undefined) continue;
        const upper = method.toUpperCase();
        usedMethods.add(upper);
        if (!CORS_METHODS.includes(upper)) {
          missing.push(`${upper} ${path}`);
        }
      }
    }

    // 문서가 비어 통과하는 일을 막는다: PATCH 라우트(LOCATION-5)가 실제로 모여야 한다.
    expect([...usedMethods]).toContain('PATCH');
    expect(missing).toEqual([]);
  });

  it('목록의 다른 출처도 자기 출처로 허용된다', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/health')
      .set('Origin', OTHER_ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'GET');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(
      OTHER_ALLOWED_ORIGIN,
    );
  });

  it('허용 출처의 GET /api/v1/health 응답에 Access-Control-Allow-Origin 이 붙는다', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', ALLOWED_ORIGIN);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-expose-headers']).toBe(EXPOSED_HEADERS);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it(`허용 출처의 손님 API 가 ${LIMIT}회를 넘어 429 가 돼도 CORS 헤더와 노출 헤더가 붙는다`, async () => {
    for (let i = 1; i <= LIMIT; i += 1) {
      const ok = await request(app.getHttpServer())
        .get(NEARBY)
        .set('Origin', ALLOWED_ORIGIN);
      expect(ok.status).toBe(200);
      expect(ok.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      expect(ok.headers['access-control-expose-headers']).toBe(EXPOSED_HEADERS);
      expect(ok.headers['x-ratelimit-limit']).toBe(String(LIMIT));
      expect(ok.headers['x-ratelimit-remaining']).toBe(String(LIMIT - i));
      expect(ok.headers['x-ratelimit-reset']).toBeDefined();
    }

    const blocked = await request(app.getHttpServer())
      .get(NEARBY)
      .set('Origin', ALLOWED_ORIGIN);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(blocked.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(blocked.headers['access-control-expose-headers']).toBe(
      EXPOSED_HEADERS,
    );
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('허용 안 된 출처의 preflight 에는 Access-Control-Allow-Origin 이 없다', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/auth/logout')
      .set('Origin', DISALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('허용 안 된 출처의 GET 에는 Access-Control-Allow-Origin 이 없다', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', DISALLOWED_ORIGIN);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
