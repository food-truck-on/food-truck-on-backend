import { Test } from '@nestjs/testing';
import {
  InternalServerErrorException,
  Logger,
  type INestApplication,
} from '@nestjs/common';
import { getOptionsToken } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { createCustomerThrottlerOptions } from '../src/customer/customer-rate-limit.js';
import { CustomerRepository } from '../src/customer/customer.repository.js';
import { FoodTrucksRepository } from '../src/food-trucks/food-trucks.repository.js';
import { NotificationsRepository } from '../src/notifications/notifications.repository.js';
import { TRUCK_SUBSCRIPTION_LIMIT } from '../src/notifications/notifications.service.js';
import { InMemoryCustomerRepository } from './support/customer-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';
import { InMemoryNotificationsRepository } from './support/notification-fakes.js';
import {
  fakeEndpoint,
  fakePushKeys,
  fakePushSubscription,
} from './support/push-subscription-fixtures.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

const VAPID_PUBLIC_KEY_PATH = '/api/v1/customer/notifications/vapid-public-key';
const NEARBY_PATH = '/api/v1/customer/notifications/nearby';
const subscribePath = (foodTruckId: number | string) =>
  `/api/v1/customer/food-trucks/${foodTruckId}/subscribe`;

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

interface Fakes {
  foodTrucks: InMemoryFoodTrucksRepository;
  notifications: InMemoryNotificationsRepository;
}

/**
 * 앱을 만든다. `rateLimit` 을 주면 손님 요청 수 제한을 그 값으로 낮추고(전역 ThrottlerModule 설정을 바꾼다)
 * 프록시 한 대 뒤(X-Forwarded-For 로 IP 를 정함)로 띄운다.
 */
async function createApp(
  rateLimit?: number,
): Promise<{ app: INestApplication } & Fakes> {
  const foodTrucks = new InMemoryFoodTrucksRepository();
  const sessions = new InMemorySessionsRepository();
  const menus = new InMemoryMenusRepository();
  const notifications = new InMemoryNotificationsRepository(foodTrucks);
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FoodTrucksRepository)
    .useValue(foodTrucks)
    .overrideProvider(CustomerRepository)
    .useValue(new InMemoryCustomerRepository(sessions, foodTrucks, menus))
    .overrideProvider(NotificationsRepository)
    .useValue(notifications);
  if (rateLimit !== undefined) {
    builder = builder
      .overrideProvider(getOptionsToken())
      .useValue(createCustomerThrottlerOptions(rateLimit));
  }
  const app = (await builder.compile()).createNestApplication();
  setupApp(app, {
    swaggerEnabled: true,
    ...(rateLimit !== undefined ? { trustProxyHops: 1 } : {}),
  });
  await app.init();
  return { app, foodTrucks, notifications };
}

describe('Notification subscribe (e2e)', () => {
  let app: INestApplication;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let notifications: InMemoryNotificationsRepository;
  let ownerSeq = 0;

  /** 트럭을 심는다(사장님마다 하나). id 를 돌려준다. */
  async function truck(name = '타코야끼 달인'): Promise<number> {
    ownerSeq += 1;
    const created = await foodTrucks.create({
      ownerId: 1000 + ownerSeq,
      name,
      shareSlug: `truck-${ownerSeq}`,
    });
    return created.id;
  }

  const subscribe = (foodTruckId: number | string, body: unknown) =>
    request(app.getHttpServer())
      .post(subscribePath(foodTruckId))
      .send(body as object);
  const unsubscribe = (foodTruckId: number | string, body: unknown) =>
    request(app.getHttpServer())
      .delete(subscribePath(foodTruckId))
      .send(body as object);
  const subscribeNearby = (body: unknown) =>
    request(app.getHttpServer())
      .post(NEARBY_PATH)
      .send(body as object);
  const unsubscribeNearby = (body: unknown) =>
    request(app.getHttpServer())
      .delete(NEARBY_PATH)
      .send(body as object);

  beforeAll(async () => {
    ({ app, foodTrucks, notifications } = await createApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    foodTrucks.clear();
    notifications.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('GET vapid-public-key (NOTIFICATION-4)', () => {
    it('서버 VAPID 공개키만 { public_key } 로 답한다(인증 없음)', async () => {
      const res = await request(app.getHttpServer()).get(VAPID_PUBLIC_KEY_PATH);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ public_key: process.env.VAPID_PUBLIC_KEY });
      expect(res.text).not.toContain(String(process.env.VAPID_PRIVATE_KEY));
    });
  });

  describe('POST food-trucks/:foodTruckId/subscribe (NOTIFICATION-1)', () => {
    it('구독하면 204(본문 없음)이고 브라우저 구독과 트럭 구독을 저장한다', async () => {
      const id = await truck();
      const subscription = fakePushSubscription();

      const res = await subscribe(id, { subscription });

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(notifications.byEndpoint(subscription.endpoint)).toMatchObject({
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      });
      expect(notifications.trucksOf(subscription.endpoint)).toEqual([id]);
    });

    it('같은 구독을 반복하면 204 이고 한 번만 저장한다(멱등). 키가 바뀌면 갱신한다', async () => {
      const id = await truck();
      const subscription = fakePushSubscription();

      expect((await subscribe(id, { subscription })).status).toBe(204);
      expect((await subscribe(id, { subscription })).status).toBe(204);
      const keys = fakePushKeys();
      expect(
        (await subscribe(id, { subscription: { ...subscription, keys } }))
          .status,
      ).toBe(204);

      expect(notifications.pushSubscriptions.size).toBe(1);
      expect(notifications.trucksOf(subscription.endpoint)).toEqual([id]);
      expect(notifications.byEndpoint(subscription.endpoint)).toMatchObject(
        keys,
      );
    });

    it('한 브라우저가 여러 트럭을 구독할 수 있고, 브라우저마다 따로다', async () => {
      const first = await truck('첫 트럭');
      const second = await truck('둘째 트럭');
      const browserA = fakePushSubscription();
      const browserB = fakePushSubscription(
        fakeEndpoint('updates.push.services.mozilla.com', '/wpush/v2/'),
      );

      await subscribe(first, { subscription: browserA });
      await subscribe(second, { subscription: browserA });
      await subscribe(second, { subscription: browserB });

      expect(notifications.trucksOf(browserA.endpoint)).toEqual([
        first,
        second,
      ]);
      expect(notifications.trucksOf(browserB.endpoint)).toEqual([second]);
    });

    it('인증 헤더가 없어도, 엉터리여도 보지 않는다', async () => {
      const id = await truck();

      const res = await request(app.getHttpServer())
        .post(subscribePath(id))
        .set('Authorization', 'Bearer not-a-token')
        .send({ subscription: fakePushSubscription() });

      expect(res.status).toBe(204);
    });

    it('트럭이 없으면 404 이고 아무것도 저장하지 않는다', async () => {
      const res = await subscribe(9999, {
        subscription: fakePushSubscription(),
      });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: '푸드트럭을 찾을 수 없습니다.' },
      });
      expect(notifications.pushSubscriptions.size).toBe(0);
    });

    it.each(['abc', '0', '-1', '01', '1.5', '1e3'])(
      'foodTruckId 가 %s 면 400',
      async (foodTruckId) => {
        const res = await subscribe(foodTruckId, {
          subscription: fakePushSubscription(),
        });

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      },
    );

    it.each([
      ['http', 'http://fcm.googleapis.com/fcm/send/abc'],
      ['허용 목록 밖 호스트', 'https://attacker.example/fcm/send/abc'],
      ['접미사 우회', 'https://evilnotify.windows.com/w/?token=abc'],
      ['다른 포트', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
      ['사용자 정보', 'https://user:pass@fcm.googleapis.com/fcm/send/abc'],
      ['IP 주소', 'https://169.254.169.254/latest/meta-data'],
      ['localhost', 'https://localhost/fcm/send/abc'],
      ['1000자 초과', `https://fcm.googleapis.com/${'a'.repeat(1000)}`],
      ['슬래시 없는 스킴', 'https:fcm.googleapis.com/fcm/send/abc'],
      ['대문자 스킴', 'HTTPS://fcm.googleapis.com/fcm/send/abc'],
      ['대문자 호스트', 'https://FCM.googleapis.com/fcm/send/abc'],
      ['기본 포트 :443', 'https://fcm.googleapis.com:443/fcm/send/abc'],
      ['빈 사용자 정보(@)', 'https://@fcm.googleapis.com/fcm/send/abc'],
      ['빈 사용자 정보(:@)', 'https://:@fcm.googleapis.com/fcm/send/abc'],
      ['퍼센트 인코딩 호스트', 'https://fcm%2Egoogleapis.com/fcm/send/abc'],
    ])(
      'endpoint 가 %s 면 400 이고 응답에 endpoint 를 담지 않는다',
      async (_label, endpoint) => {
        const id = await truck();

        const res = await subscribe(id, {
          subscription: { ...fakePushSubscription(), endpoint },
        });

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        expect(res.body.error.message).toContain('subscription.endpoint');
        expect(res.text).not.toContain(endpoint);
        expect(notifications.pushSubscriptions.size).toBe(0);
      },
    );

    it.each([
      [
        'p256dh 가 64바이트',
        { p256dh: Buffer.alloc(64, 1).toString('base64url') },
      ],
      ['p256dh 가 base64(+/=)', { p256dh: `${'A+/'.repeat(29)}=` }],
      [
        'p256dh 가 곡선 위의 점이 아님',
        {
          p256dh: Buffer.concat([
            Buffer.from([0x04]),
            Buffer.alloc(64, 1),
          ]).toString('base64url'),
        },
      ],
      [
        'p256dh 가 0x04 로 시작하지 않음',
        {
          p256dh: Buffer.concat([
            Buffer.from([0x05]),
            Buffer.alloc(64, 1),
          ]).toString('base64url'),
        },
      ],
      ['auth 가 15바이트', { auth: Buffer.alloc(15, 1).toString('base64url') }],
      ['auth 가 숫자', { auth: 123 }],
    ])('%s 면 400', async (_label, override) => {
      const id = await truck();
      const subscription = fakePushSubscription();

      const res = await subscribe(id, {
        subscription: {
          ...subscription,
          keys: { ...subscription.keys, ...override },
        },
      });

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it.each([
      ['본문 없음', undefined],
      ['subscription 없음', { endpoint: fakeEndpoint() }],
      ['keys 없음', { subscription: { endpoint: fakeEndpoint() } }],
      ['subscription 이 문자열', { subscription: 'x' }],
    ])('%s 이면 400', async (_label, body) => {
      const id = await truck();

      const res = await subscribe(id, body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it(`브라우저 하나당 트럭 ${TRUCK_SUBSCRIPTION_LIMIT}개까지. 넘으면 409, 이미 구독한 트럭은 다시 보내도 204`, async () => {
      const subscription = fakePushSubscription();
      const ids: number[] = [];
      for (let i = 0; i < TRUCK_SUBSCRIPTION_LIMIT; i += 1) {
        ids.push(await truck(`트럭 ${i}`));
      }
      // 저장소에 직접 채운다(요청 100번 대신).
      const subscriptionId = await notifications.upsertPushSubscription({
        endpoint: subscription.endpoint,
        ...subscription.keys,
      });
      for (const id of ids) {
        await notifications.addTruckSubscription(subscriptionId, id);
      }
      const extra = await truck('하나 더');

      const over = await subscribe(extra, { subscription });
      expect(over.status).toBe(409);
      expect(over.body).toEqual({
        error: {
          code: 'CONFLICT',
          message: `오픈 알림은 푸드트럭 ${TRUCK_SUBSCRIPTION_LIMIT}개까지 구독할 수 있습니다.`,
        },
      });
      expect(notifications.trucksOf(subscription.endpoint)).toHaveLength(
        TRUCK_SUBSCRIPTION_LIMIT,
      );

      expect((await subscribe(ids[0], { subscription })).status).toBe(204);

      // 하나 해지하면 다시 새 트럭을 받는다.
      expect(
        (await unsubscribe(ids[1], { endpoint: subscription.endpoint })).status,
      ).toBe(204);
      expect((await subscribe(extra, { subscription })).status).toBe(204);
    });

    it('DB 오류면 500 이고 응답·로그에 endpoint·키 원문이 없다', async () => {
      const logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const id = await truck();
      const subscription = fakePushSubscription();
      notifications.upsertPushSubscriptionError =
        new InternalServerErrorException();

      const res = await subscribe(id, { subscription });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: '서버 내부 오류가 발생했습니다.',
        },
      });
      for (const value of [
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth,
      ]) {
        expect(res.text).not.toContain(value);
        expect(JSON.stringify(logError.mock.calls)).not.toContain(value);
      }
    });
  });

  describe('DELETE food-trucks/:foodTruckId/subscribe (NOTIFICATION-3)', () => {
    it('그 트럭 구독만 지운다(다른 트럭·주변 구독은 그대로)', async () => {
      const first = await truck('첫 트럭');
      const second = await truck('둘째 트럭');
      const subscription = fakePushSubscription();
      await subscribe(first, { subscription });
      await subscribe(second, { subscription });
      await subscribeNearby({ subscription, lat: 37.5, lng: 127 });

      const res = await unsubscribe(first, { endpoint: subscription.endpoint });

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(notifications.trucksOf(subscription.endpoint)).toEqual([second]);
      expect(notifications.nearbyOf(subscription.endpoint)).toBeDefined();
    });

    it('구독·트럭이 없어도 204(존재 여부를 알려 주지 않는다)', async () => {
      const id = await truck();

      expect((await unsubscribe(id, { endpoint: fakeEndpoint() })).status).toBe(
        204,
      );
      expect(
        (await unsubscribe(9999, { endpoint: fakeEndpoint() })).status,
      ).toBe(204);
    });

    it.each([
      ['endpoint 없음', {}],
      ['허용 목록 밖', { endpoint: 'https://attacker.example/x' }],
    ])('%s 이면 400', async (_label, body) => {
      const res = await unsubscribe(1, body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it('foodTruckId 가 양의 정수가 아니면 400', async () => {
      const res = await unsubscribe('abc', { endpoint: fakeEndpoint() });

      expect(res.status).toBe(400);
    });
  });

  describe('POST notifications/nearby (NOTIFICATION-2)', () => {
    it('구독하면 204, radius 를 생략하면 1000', async () => {
      const subscription = fakePushSubscription();

      const res = await subscribeNearby({ subscription, lat: 37.5, lng: 127 });

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(notifications.nearbyOf(subscription.endpoint)).toEqual({
        latitude: 37.5,
        longitude: 127,
        radiusM: 1000,
      });
    });

    it('다시 구독하면 영역을 교체한다(브라우저당 하나)', async () => {
      const subscription = fakePushSubscription();
      await subscribeNearby({ subscription, lat: 37.5, lng: 127 });

      const res = await subscribeNearby({
        subscription,
        lat: 35.1,
        lng: 129.0,
        radius: 5000,
      });

      expect(res.status).toBe(204);
      expect(notifications.pushSubscriptions.size).toBe(1);
      expect(notifications.nearbySubscriptions.size).toBe(1);
      expect(notifications.nearbyOf(subscription.endpoint)).toEqual({
        latitude: 35.1,
        longitude: 129,
        radiusM: 5000,
      });
    });

    it('인증 헤더를 보지 않는다', async () => {
      const res = await request(app.getHttpServer())
        .post(NEARBY_PATH)
        .set('Authorization', 'Bearer not-a-token')
        .send({ subscription: fakePushSubscription(), lat: 37.5, lng: 127 });

      expect(res.status).toBe(204);
    });

    it.each([
      ['lat 이 문자열', { lat: '37.5' }, 'lat 은 숫자여야 합니다.'],
      ['lat 범위 밖', { lat: 91 }, 'lat 은 90 이하여야 합니다.'],
      ['lng 범위 밖', { lng: -181 }, 'lng 는 -180 이상이어야 합니다.'],
      ['radius 가 소수', { radius: 1000.5 }, 'radius 는 정수여야 합니다.'],
      ['radius 가 작음', { radius: 99 }, 'radius 는 100 이상이어야 합니다.'],
      ['radius 가 큼', { radius: 5001 }, 'radius 는 5000 이하여야 합니다.'],
      [
        'endpoint 가 허용 목록 밖',
        {
          subscription: {
            ...fakePushSubscription(),
            endpoint: 'https://x.example/a',
          },
        },
        'subscription.endpoint',
      ],
    ])('%s 면 400', async (_label, override, message) => {
      const res = await subscribeNearby({
        subscription: fakePushSubscription(),
        lat: 37.5,
        lng: 127,
        ...override,
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
      expect(res.body.error.message).toContain(message);
      expect(notifications.nearbySubscriptions.size).toBe(0);
    });

    it('lat·lng 가 없으면 400', async () => {
      const res = await subscribeNearby({
        subscription: fakePushSubscription(),
      });

      expect(res.status).toBe(400);
    });
  });

  describe('DELETE notifications/nearby (NOTIFICATION-5)', () => {
    it('주변 구독만 지우고 트럭 구독은 둔다', async () => {
      const id = await truck();
      const subscription = fakePushSubscription();
      await subscribe(id, { subscription });
      await subscribeNearby({ subscription, lat: 37.5, lng: 127 });

      const res = await unsubscribeNearby({ endpoint: subscription.endpoint });

      expect(res.status).toBe(204);
      expect(notifications.nearbyOf(subscription.endpoint)).toBeUndefined();
      expect(notifications.trucksOf(subscription.endpoint)).toEqual([id]);
    });

    it('구독이 없어도 204', async () => {
      expect(
        (await unsubscribeNearby({ endpoint: fakeEndpoint() })).status,
      ).toBe(204);
    });

    it('endpoint 가 허용 목록 밖이면 400', async () => {
      const res = await unsubscribeNearby({ endpoint: 'http://localhost/x' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });
  });

  it('Swagger 문서: Notification 태그, 5개 엔드포인트, 429 응답', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');
    const paths = res.body.paths as Record<
      string,
      Record<string, { tags: string[]; responses: Record<string, unknown> }>
    >;

    const operations = [
      paths['/api/v1/customer/notifications/vapid-public-key']?.get,
      paths['/api/v1/customer/food-trucks/{foodTruckId}/subscribe']?.post,
      paths['/api/v1/customer/food-trucks/{foodTruckId}/subscribe']?.delete,
      paths['/api/v1/customer/notifications/nearby']?.post,
      paths['/api/v1/customer/notifications/nearby']?.delete,
    ];
    for (const operation of operations) {
      expect(operation?.tags).toEqual(['Notification']);
      expect(operation?.responses).toHaveProperty('429');
    }
    for (const operation of operations.slice(1)) {
      expect(operation?.responses).toHaveProperty('204');
      expect(operation?.responses).toHaveProperty('400');
    }
    expect(operations[1]?.responses).toHaveProperty('404');
    expect(operations[1]?.responses).toHaveProperty('409');
  });
});

describe('Notification rate limit (e2e)', () => {
  /** 이 블록에서 쓰는 낮은 제한(IP 당 1분 3회) */
  const LIMIT = 3;
  let app: INestApplication;
  let foodTrucks: InMemoryFoodTrucksRepository;

  beforeAll(async () => {
    ({ app, foodTrucks } = await createApp(LIMIT));
  });

  afterAll(async () => {
    await app.close();
  });

  const from = (ip: string) => ({
    nearbyTrucks: () =>
      request(app.getHttpServer())
        .get('/api/v1/customer/food-trucks/nearby?lat=37.5&lng=127')
        .set('X-Forwarded-For', ip),
    publicKey: () =>
      request(app.getHttpServer())
        .get(VAPID_PUBLIC_KEY_PATH)
        .set('X-Forwarded-For', ip),
    subscribe: (foodTruckId: number) =>
      request(app.getHttpServer())
        .post(subscribePath(foodTruckId))
        .set('X-Forwarded-For', ip)
        .send({ subscription: fakePushSubscription() }),
    unsubscribeNearby: () =>
      request(app.getHttpServer())
        .delete(NEARBY_PATH)
        .set('X-Forwarded-For', ip)
        .send({ endpoint: fakeEndpoint() }),
  });

  function expectTooManyRequests(res: request.Response): void {
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      },
    });
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  }

  it('알림 API 와 손님 목록 API 를 한 바구니로 센다', async () => {
    const client = from('203.0.113.10');
    const created = await foodTrucks.create({
      ownerId: 1,
      name: '타코야끼 달인',
      shareSlug: 'rate-limit-truck',
    });

    const first = await client.nearbyTrucks();
    expect(first.status).toBe(200);
    expect(first.headers['x-ratelimit-limit']).toBe(String(LIMIT));
    expect((await client.subscribe(created.id)).status).toBe(204);
    expect((await client.publicKey()).status).toBe(200);

    expectTooManyRequests(await client.unsubscribeNearby());
    expectTooManyRequests(await client.nearbyTrucks());
  });

  it('손님 목록 API 로 다 쓰면 알림 API 도 막힌다', async () => {
    const client = from('203.0.113.11');
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await client.nearbyTrucks()).status).toBe(200);
    }

    expectTooManyRequests(await client.publicKey());
  });

  it('잘못된 요청(400)도 센다', async () => {
    const ip = '203.0.113.12';
    const bad = () =>
      request(app.getHttpServer())
        .post(NEARBY_PATH)
        .set('X-Forwarded-For', ip)
        .send({});
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await bad()).status).toBe(400);
    }

    expectTooManyRequests(await bad());
  });

  it('다른 IP 는 따로 센다', async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await from('203.0.113.13').publicKey();
    }
    expectTooManyRequests(await from('203.0.113.13').publicKey());

    expect((await from('203.0.113.14').publicKey()).status).toBe(200);
  });
});
