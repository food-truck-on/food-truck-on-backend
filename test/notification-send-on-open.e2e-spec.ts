import { Test } from '@nestjs/testing';
import { Logger, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { MockInstance } from 'vitest';
import { WebPushError } from 'web-push';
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
import { OpenNotificationService } from '../src/notifications/open-notification.service.js';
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
import { fakePushSubscription } from './support/push-subscription-fixtures.js';
import { InMemorySessionsRepository } from './support/session-fakes.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');

const LOCATION_BODY = {
  latitude: 37.1234567,
  longitude: 127.1234567,
  location_label: '행복아파트 정문 앞',
};

/** 세션 위치에서 북쪽으로 `meters` 떨어진 위도(위도 1도 ≈ 111,195m) */
const northOf = (meters: number) =>
  Number((LOCATION_BODY.latitude + meters / 111_195.08).toFixed(7));

const NEARBY_PATH = '/api/v1/customer/notifications/nearby';
const subscribePath = (foodTruckId: number) =>
  `/api/v1/customer/food-trucks/${foodTruckId}/subscribe`;

describe('Notification send on open (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
  let sessions: InMemorySessionsRepository;
  let locations: InMemoryLocationsRepository;
  let notifications: InMemoryNotificationsRepository;
  const sender = new FakePushSender();
  let notifyOpened: MockInstance<OpenNotificationService['notifyOpened']>;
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

  /** 사장님 흐름: 로그인 → 트럭 등록 → 메뉴 → 오늘 세션 → 위치. 오픈 직전 세션을 돌려준다. */
  async function readySession(
    code = 'code-1',
    providerId = 'kakao-owner',
    name = '타코야끼 달인',
  ) {
    const bearer = await login(code, providerId);
    const truck = await request(app.getHttpServer())
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name })
      .expect(201);
    const truckId = truck.body.id as number;
    await request(app.getHttpServer())
      .post(`/api/v1/food-trucks/${truckId}/menus`)
      .set('Authorization', bearer)
      .send({ name: '타코야끼 8알', price: 5000 })
      .expect(201);
    const today = await request(app.getHttpServer())
      .get(`/api/v1/food-trucks/${truckId}/sessions/today`)
      .set('Authorization', bearer)
      .expect(200);
    const sessionId = today.body.id as number;
    await request(app.getHttpServer())
      .put(`/api/v1/sessions/${sessionId}/location`)
      .set('Authorization', bearer)
      .send(LOCATION_BODY)
      .expect(200);
    return {
      bearer,
      truckId,
      sessionId,
      shareUrl: truck.body.share_url as string,
    };
  }

  function open(sessionId: number, bearer: string) {
    return request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/open`)
      .set('Authorization', bearer);
  }

  /** 손님: 트럭 구독 */
  async function subscribeTruck(
    truckId: number,
    subscription = fakePushSubscription(),
  ) {
    await request(app.getHttpServer())
      .post(subscribePath(truckId))
      .send({ subscription })
      .expect(204);
    return subscription;
  }

  /** 손님: 세션 위치에서 북쪽으로 `meters` 떨어진 곳 반경 `radius` 주변 구독 */
  async function subscribeNearby(
    meters: number,
    radius: number,
    subscription = fakePushSubscription(),
  ) {
    await request(app.getHttpServer())
      .post(NEARBY_PATH)
      .send({
        subscription,
        lat: northOf(meters),
        lng: LOCATION_BODY.longitude,
        radius,
      })
      .expect(204);
    return subscription;
  }

  /** 기다리지 않고 시작한 오픈 알림이 모두 끝날 때까지 기다린다. */
  async function settleNotifications() {
    await Promise.all(notifyOpened.mock.results.map((result) => result.value));
  }

  const sentEndpoints = () =>
    sender.sent.map((push) => push.subscription.endpoint).sort();

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    sessions = new InMemorySessionsRepository();
    locations = new InMemoryLocationsRepository();
    notifications = new InMemoryNotificationsRepository(foodTrucks);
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
      .overrideProvider(NotificationsRepository)
      .useValue(notifications)
      .overrideProvider(PUSH_SENDER)
      .useValue(sender)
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
    notifications.clear();
    sender.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
    notifyOpened = vi.spyOn(app.get(OpenNotificationService), 'notifyOpened');
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('오픈하면 트럭 구독자와 반경 안 주변 구독자에게 한 번씩 보낸다(반경 밖·다른 트럭 구독자 제외)', async () => {
    const owner = await readySession();
    const other = await readySession('code-2', 'kakao-other', '떡볶이 명가');
    const truckOnly = await subscribeTruck(owner.truckId);
    const nearbyIn = await subscribeNearby(500, 1000);
    const nearbyOut = await subscribeNearby(3000, 1000);
    const both = await subscribeTruck(owner.truckId);
    await subscribeNearby(100, 500, both);
    const otherTruck = await subscribeTruck(other.truckId);

    const res = await open(owner.sessionId, owner.bearer).expect(200);
    await settleNotifications();

    expect(res.body).toMatchObject({ id: owner.sessionId, status: 'open' });
    expect(sentEndpoints()).toEqual(
      [truckOnly.endpoint, nearbyIn.endpoint, both.endpoint].sort(),
    );
    expect(sentEndpoints()).not.toContain(nearbyOut.endpoint);
    expect(sentEndpoints()).not.toContain(otherTruck.endpoint);
    const push = sender.sent.find(
      (sent) => sent.subscription.endpoint === truckOnly.endpoint,
    );
    expect(push?.subscription.keys).toEqual(truckOnly.keys);
    expect(JSON.parse(push?.payload ?? '')).toEqual({
      type: 'truck_opened',
      food_truck_id: owner.truckId,
      title: '타코야끼 달인 오픈',
      body: LOCATION_BODY.location_label,
      url: res.body.share_url,
    });
    expect(res.body.share_url).toBe(owner.shareUrl);
    expect(res.body.share_url.startsWith(`${frontOrigin}/t/`)).toBe(true);
    expect(push?.options).toMatchObject({
      TTL: 3600,
      vapidDetails: {
        subject: process.env.VAPID_SUBJECT,
        publicKey: process.env.VAPID_PUBLIC_KEY,
        privateKey: process.env.VAPID_PRIVATE_KEY,
      },
    });
  });

  it('푸시 서비스가 410 이면 그 브라우저 구독(트럭·주변 포함)을 지워 다시 구독해야 한다', async () => {
    const owner = await readySession();
    const expired = await subscribeTruck(owner.truckId);
    await subscribeNearby(100, 1000, expired);
    const alive = await subscribeTruck(owner.truckId);
    sender.respond = (endpoint) =>
      endpoint === expired.endpoint
        ? Promise.reject(new WebPushError('Gone', 410, {}, '', endpoint))
        : Promise.resolve({ statusCode: 201 });

    await open(owner.sessionId, owner.bearer).expect(200);
    await settleNotifications();

    expect(notifications.byEndpoint(expired.endpoint)).toBeUndefined();
    expect(notifications.trucksOf(expired.endpoint)).toEqual([]);
    expect(notifications.nearbyOf(expired.endpoint)).toBeUndefined();
    expect(notifications.trucksOf(alive.endpoint)).toEqual([owner.truckId]);

    await subscribeTruck(owner.truckId, expired);
    expect(notifications.trucksOf(expired.endpoint)).toEqual([owner.truckId]);
  });

  it('발송기가 실패해도(거절·동기 예외) 오픈은 200 이고 응답은 그대로다', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const owner = await readySession();
    const rejected = await subscribeTruck(owner.truckId);
    await subscribeTruck(owner.truckId);
    sender.respond = (endpoint) => {
      if (endpoint === rejected.endpoint) {
        return Promise.reject(new Error('socket hang up'));
      }
      throw new Error('bad key');
    };

    const res = await open(owner.sessionId, owner.bearer);
    await settleNotifications();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: owner.sessionId,
      status: 'open',
      opened_at: NOW.toISOString(),
      share_url: owner.shareUrl,
    });
    expect(sender.sent).toHaveLength(2);
  });

  it('발송이 끝나지 않아도 오픈 응답을 기다리게 하지 않는다', async () => {
    const owner = await readySession();
    await subscribeTruck(owner.truckId);
    sender.respond = () => new Promise(() => undefined);

    const res = await open(owner.sessionId, owner.bearer);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('open');
  });

  it('다시 오픈하면 409 이고 알림을 또 보내지 않는다(트럭당 하루 한 번)', async () => {
    const owner = await readySession();
    await subscribeTruck(owner.truckId);
    await open(owner.sessionId, owner.bearer).expect(200);
    await settleNotifications();
    expect(sender.sent).toHaveLength(1);

    await open(owner.sessionId, owner.bearer).expect(409);
    await settleNotifications();

    expect(notifyOpened).toHaveBeenCalledTimes(1);
    expect(sender.sent).toHaveLength(1);
  });

  it('구독자가 없으면 아무것도 보내지 않는다', async () => {
    const owner = await readySession();

    await open(owner.sessionId, owner.bearer).expect(200);
    await settleNotifications();

    expect(notifyOpened).toHaveBeenCalledTimes(1);
    expect(sender.sent).toEqual([]);
  });
});
