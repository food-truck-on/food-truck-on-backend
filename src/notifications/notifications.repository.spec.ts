import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MockInstance } from 'vitest';
import {
  NEARBY_TARGET_COLUMNS,
  NotificationsRepository,
  OPEN_NOTIFICATION_MAX_TARGETS,
  redactSubscriptionValues,
  TRUCK_TARGET_COLUMNS,
} from './notifications.repository.js';

interface Call {
  method: string;
  args: unknown[];
}

type Result = { data?: unknown; error: unknown; count?: number | null };

/** supabase-js 쿼리 빌더를 흉내 낸다. 호출을 기록하고, await 하면 정해 둔 결과를 돌려준다. */
function fakeClient(result: Result) {
  const calls: Call[] = [];
  const builder = Promise.resolve(result) as Promise<unknown> &
    Record<string, unknown>;
  for (const method of [
    'select',
    'eq',
    'upsert',
    'delete',
    'single',
    'maybeSingle',
    'gte',
    'lte',
    'order',
    'limit',
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const ENDPOINT =
  'https://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuvwxyz0123';
const SUBSCRIPTION = {
  endpoint: ENDPOINT,
  p256dh: 'BP256dhPublicKeyValueForTestsOnly0123456789',
  auth: 'AuthSecretValue0123456',
};

const DB_ERROR = { code: 'XX000', message: 'boom' };

const BOX = {
  minLatitude: 37.1,
  maxLatitude: 37.2,
  longitude: { min: 127.1, max: 127.2 },
};

const PUSH_ROW = {
  id: '7',
  endpoint: ENDPOINT,
  p256dh: SUBSCRIPTION.p256dh,
  auth: SUBSCRIPTION.auth,
};

const PUSH_TARGET = { id: 7, ...SUBSCRIPTION };

describe('NotificationsRepository', () => {
  let logError: MockInstance<Logger['error']>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('foodTruckExists', () => {
    it('food_trucks 에서 id 만 읽는다', async () => {
      const { client, calls } = fakeClient({ data: { id: 3 }, error: null });

      await expect(
        new NotificationsRepository(client).foodTruckExists(3),
      ).resolves.toBe(true);
      expect(calls).toEqual([
        { method: 'from', args: ['food_trucks'] },
        { method: 'select', args: ['id'] },
        { method: 'eq', args: ['id', 3] },
        { method: 'maybeSingle', args: [] },
      ]);
    });

    it('없으면 false', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new NotificationsRepository(client).foodTruckExists(3),
      ).resolves.toBe(false);
    });
  });

  describe('upsertPushSubscription', () => {
    it('endpoint 기준으로 upsert 하고 id 를 돌려준다', async () => {
      const { client, calls } = fakeClient({ data: { id: '7' }, error: null });

      await expect(
        new NotificationsRepository(client).upsertPushSubscription(
          SUBSCRIPTION,
        ),
      ).resolves.toBe(7);
      expect(calls).toEqual([
        { method: 'from', args: ['push_subscriptions'] },
        {
          method: 'upsert',
          args: [
            {
              endpoint: ENDPOINT,
              p256dh: SUBSCRIPTION.p256dh,
              auth: SUBSCRIPTION.auth,
            },
            { onConflict: 'endpoint' },
          ],
        },
        { method: 'select', args: ['id'] },
        { method: 'single', args: [] },
      ]);
    });
  });

  describe('findPushSubscriptionId', () => {
    it('endpoint 로 id 를 찾는다', async () => {
      const { client, calls } = fakeClient({ data: { id: 7 }, error: null });

      await expect(
        new NotificationsRepository(client).findPushSubscriptionId(ENDPOINT),
      ).resolves.toBe(7);
      expect(calls).toEqual([
        { method: 'from', args: ['push_subscriptions'] },
        { method: 'select', args: ['id'] },
        { method: 'eq', args: ['endpoint', ENDPOINT] },
        { method: 'maybeSingle', args: [] },
      ]);
    });

    it('없으면 null', async () => {
      const { client } = fakeClient({ data: null, error: null });

      await expect(
        new NotificationsRepository(client).findPushSubscriptionId(ENDPOINT),
      ).resolves.toBeNull();
    });
  });

  describe('hasTruckSubscription', () => {
    it('(구독, 트럭) 행이 있는지 본다', async () => {
      const { client, calls } = fakeClient({
        data: { food_truck_id: 3 },
        error: null,
      });

      await expect(
        new NotificationsRepository(client).hasTruckSubscription(7, 3),
      ).resolves.toBe(true);
      expect(calls).toEqual([
        { method: 'from', args: ['truck_open_subscriptions'] },
        { method: 'select', args: ['food_truck_id'] },
        { method: 'eq', args: ['push_subscription_id', 7] },
        { method: 'eq', args: ['food_truck_id', 3] },
        { method: 'maybeSingle', args: [] },
      ]);
    });
  });

  describe('countTruckSubscriptions', () => {
    it('행을 읽지 않고(head) 정확한 개수만 센다', async () => {
      const { client, calls } = fakeClient({
        data: null,
        count: 42,
        error: null,
      });

      await expect(
        new NotificationsRepository(client).countTruckSubscriptions(7),
      ).resolves.toBe(42);
      expect(calls).toEqual([
        { method: 'from', args: ['truck_open_subscriptions'] },
        {
          method: 'select',
          args: ['food_truck_id', { count: 'exact', head: true }],
        },
        { method: 'eq', args: ['push_subscription_id', 7] },
      ]);
    });

    it('count 가 null 이면 0', async () => {
      const { client } = fakeClient({ data: null, count: null, error: null });

      await expect(
        new NotificationsRepository(client).countTruckSubscriptions(7),
      ).resolves.toBe(0);
    });
  });

  describe('addTruckSubscription', () => {
    it('중복이면 무시하는 upsert(ignoreDuplicates)로 넣는다', async () => {
      const { client, calls } = fakeClient({ data: null, error: null });

      await new NotificationsRepository(client).addTruckSubscription(7, 3);

      expect(calls).toEqual([
        { method: 'from', args: ['truck_open_subscriptions'] },
        {
          method: 'upsert',
          args: [
            { push_subscription_id: 7, food_truck_id: 3 },
            {
              onConflict: 'push_subscription_id,food_truck_id',
              ignoreDuplicates: true,
            },
          ],
        },
      ]);
    });
  });

  describe('deleteTruckSubscription', () => {
    it('그 트럭 구독만 지운다', async () => {
      const { client, calls } = fakeClient({ data: null, error: null });

      await new NotificationsRepository(client).deleteTruckSubscription(7, 3);

      expect(calls).toEqual([
        { method: 'from', args: ['truck_open_subscriptions'] },
        { method: 'delete', args: [] },
        { method: 'eq', args: ['push_subscription_id', 7] },
        { method: 'eq', args: ['food_truck_id', 3] },
      ]);
    });
  });

  describe('upsertNearbySubscription', () => {
    it('브라우저 구독 id 기준으로 넣거나 교체한다', async () => {
      const { client, calls } = fakeClient({ data: null, error: null });

      await new NotificationsRepository(client).upsertNearbySubscription(7, {
        latitude: 37.5,
        longitude: 127.1,
        radiusM: 1500,
      });

      expect(calls).toEqual([
        { method: 'from', args: ['nearby_open_subscriptions'] },
        {
          method: 'upsert',
          args: [
            {
              push_subscription_id: 7,
              latitude: 37.5,
              longitude: 127.1,
              radius_m: 1500,
            },
            { onConflict: 'push_subscription_id' },
          ],
        },
      ]);
    });
  });

  describe('deleteNearbySubscription', () => {
    it('그 브라우저의 주변 구독을 지운다', async () => {
      const { client, calls } = fakeClient({ data: null, error: null });

      await new NotificationsRepository(client).deleteNearbySubscription(7);

      expect(calls).toEqual([
        { method: 'from', args: ['nearby_open_subscriptions'] },
        { method: 'delete', args: [] },
        { method: 'eq', args: ['push_subscription_id', 7] },
      ]);
    });
  });

  describe('findTruckOpenTargets', () => {
    it('그 트럭 구독을 브라우저 구독 임베드와 함께 구독 id 순으로, 상한 + 1 개까지 읽는다', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await new NotificationsRepository(client).findTruckOpenTargets(3);

      expect(calls).toEqual([
        { method: 'from', args: ['truck_open_subscriptions'] },
        { method: 'select', args: [TRUCK_TARGET_COLUMNS] },
        { method: 'eq', args: ['food_truck_id', 3] },
        {
          method: 'order',
          args: ['push_subscription_id', { ascending: true }],
        },
        { method: 'limit', args: [OPEN_NOTIFICATION_MAX_TARGETS + 1] },
      ]);
      expect(TRUCK_TARGET_COLUMNS).toContain(
        'push_subscriptions(id, endpoint, p256dh, auth)',
      );
    });

    it('임베드를 발송 대상으로 바꾸고, 배열이면 첫 항목을, 없으면 뺀다', async () => {
      const { client } = fakeClient({
        data: [
          { push_subscription_id: 7, push_subscriptions: PUSH_ROW },
          {
            push_subscription_id: 8,
            push_subscriptions: [{ ...PUSH_ROW, id: 8 }],
          },
          { push_subscription_id: 9, push_subscriptions: null },
          { push_subscription_id: 10, push_subscriptions: [] },
        ],
        error: null,
      });

      await expect(
        new NotificationsRepository(client).findTruckOpenTargets(3),
      ).resolves.toEqual([PUSH_TARGET, { ...PUSH_TARGET, id: 8 }]);
    });

    it('상한을 넘으면 경고 로그를 남기고 자른다(endpoint 원문 없이)', async () => {
      const logWarn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const rows = Array.from(
        { length: OPEN_NOTIFICATION_MAX_TARGETS + 1 },
        (_, i) => ({
          push_subscription_id: i + 1,
          push_subscriptions: { ...PUSH_ROW, id: i + 1 },
        }),
      );
      const { client } = fakeClient({ data: rows, error: null });

      const result = await new NotificationsRepository(
        client,
      ).findTruckOpenTargets(3);

      expect(result).toHaveLength(OPEN_NOTIFICATION_MAX_TARGETS);
      expect(logWarn).toHaveBeenCalledTimes(1);
      expect(String(logWarn.mock.calls[0][0])).not.toContain(ENDPOINT);
    });
  });

  describe('findNearbyOpenCandidates', () => {
    it('구독 지점이 상자 안인 주변 구독을 구독 id 순으로, 상한 + 1 개까지 읽는다', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await new NotificationsRepository(client).findNearbyOpenCandidates(BOX);

      expect(calls).toEqual([
        { method: 'from', args: ['nearby_open_subscriptions'] },
        { method: 'select', args: [NEARBY_TARGET_COLUMNS] },
        { method: 'gte', args: ['latitude', 37.1] },
        { method: 'lte', args: ['latitude', 37.2] },
        { method: 'gte', args: ['longitude', 127.1] },
        { method: 'lte', args: ['longitude', 127.2] },
        {
          method: 'order',
          args: ['push_subscription_id', { ascending: true }],
        },
        { method: 'limit', args: [OPEN_NOTIFICATION_MAX_TARGETS + 1] },
      ]);
    });

    it('상자에 경도 범위가 없으면 경도로 거르지 않는다', async () => {
      const { client, calls } = fakeClient({ data: [], error: null });

      await new NotificationsRepository(client).findNearbyOpenCandidates({
        ...BOX,
        longitude: null,
      });

      expect(
        calls.filter((c) => c.method === 'gte' || c.method === 'lte'),
      ).toEqual([
        { method: 'gte', args: ['latitude', 37.1] },
        { method: 'lte', args: ['latitude', 37.2] },
      ]);
    });

    it('numeric 문자열 좌표·반경을 number 로 바꾸고 임베드가 없으면 뺀다', async () => {
      const { client } = fakeClient({
        data: [
          {
            push_subscription_id: 7,
            latitude: '37.1234567',
            longitude: '127.1234567',
            radius_m: 1000,
            push_subscriptions: PUSH_ROW,
          },
          {
            push_subscription_id: 8,
            latitude: 37.1,
            longitude: 127.1,
            radius_m: 500,
            push_subscriptions: null,
          },
        ],
        error: null,
      });

      await expect(
        new NotificationsRepository(client).findNearbyOpenCandidates(BOX),
      ).resolves.toEqual([
        {
          target: PUSH_TARGET,
          latitude: 37.1234567,
          longitude: 127.1234567,
          radiusM: 1000,
        },
      ]);
    });

    it('상한을 넘으면 경고 로그를 남기고 자른다', async () => {
      const logWarn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const rows = Array.from(
        { length: OPEN_NOTIFICATION_MAX_TARGETS + 1 },
        (_, i) => ({
          push_subscription_id: i + 1,
          latitude: 37.15,
          longitude: 127.15,
          radius_m: 1000,
          push_subscriptions: { ...PUSH_ROW, id: i + 1 },
        }),
      );
      const { client } = fakeClient({ data: rows, error: null });

      const result = await new NotificationsRepository(
        client,
      ).findNearbyOpenCandidates(BOX);

      expect(result).toHaveLength(OPEN_NOTIFICATION_MAX_TARGETS);
      expect(logWarn).toHaveBeenCalledTimes(1);
    });
  });

  describe('deletePushSubscription', () => {
    it('브라우저 구독을 id 로 지운다(트럭·주변 구독은 FK cascade)', async () => {
      const { client, calls } = fakeClient({ data: null, error: null });

      await new NotificationsRepository(client).deletePushSubscription(7);

      expect(calls).toEqual([
        { method: 'from', args: ['push_subscriptions'] },
        { method: 'delete', args: [] },
        { method: 'eq', args: ['id', 7] },
      ]);
    });
  });

  describe('DB 오류', () => {
    const cases: [
      string,
      (repo: NotificationsRepository) => Promise<unknown>,
    ][] = [
      ['foodTruckExists', (repo) => repo.foodTruckExists(3)],
      [
        'upsertPushSubscription',
        (repo) => repo.upsertPushSubscription(SUBSCRIPTION),
      ],
      [
        'findPushSubscriptionId',
        (repo) => repo.findPushSubscriptionId(ENDPOINT),
      ],
      ['hasTruckSubscription', (repo) => repo.hasTruckSubscription(7, 3)],
      ['countTruckSubscriptions', (repo) => repo.countTruckSubscriptions(7)],
      ['addTruckSubscription', (repo) => repo.addTruckSubscription(7, 3)],
      ['deleteTruckSubscription', (repo) => repo.deleteTruckSubscription(7, 3)],
      [
        'upsertNearbySubscription',
        (repo) =>
          repo.upsertNearbySubscription(7, {
            latitude: 37.5,
            longitude: 127.1,
            radiusM: 1000,
          }),
      ],
      ['deleteNearbySubscription', (repo) => repo.deleteNearbySubscription(7)],
      ['findTruckOpenTargets', (repo) => repo.findTruckOpenTargets(3)],
      [
        'findNearbyOpenCandidates',
        (repo) => repo.findNearbyOpenCandidates(BOX),
      ],
      ['deletePushSubscription', (repo) => repo.deletePushSubscription(7)],
    ];

    it.each(cases)('%s 는 원문을 로그로만 남기고 500', async (name, call) => {
      const { client } = fakeClient({ data: null, error: DB_ERROR });

      await expect(call(new NotificationsRepository(client))).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining(`${name} 실패: code=XX000 message=boom`),
      );
    });

    it('오류 메시지에 담긴 endpoint·키 원문은 로그에서 가린다', async () => {
      const { client } = fakeClient({
        data: null,
        error: {
          code: '23514',
          message: `bad row (${ENDPOINT}, ${SUBSCRIPTION.p256dh}, ${SUBSCRIPTION.auth})`,
        },
      });

      await expect(
        new NotificationsRepository(client).upsertPushSubscription(
          SUBSCRIPTION,
        ),
      ).rejects.toThrow(InternalServerErrorException);
      const logged = String(logError.mock.calls[0]?.[0]);
      expect(logged).toContain('code=23514');
      expect(logged).not.toContain('fcm.googleapis.com');
      expect(logged).not.toContain(SUBSCRIPTION.p256dh);
      expect(logged).not.toContain(SUBSCRIPTION.auth);
    });
  });
});

describe('redactSubscriptionValues', () => {
  it('URL 과 긴 base64url 덩어리를 가리고 짧은 문구는 둔다', () => {
    expect(
      redactSubscriptionValues(
        'duplicate key https://fcm.googleapis.com/x?y=1 AuthSecretValue0123456 on "push_subscriptions_endpoint_key"',
      ),
    ).toBe(
      'duplicate key [url] [redacted] on "push_subscriptions_endpoint_key"',
    );
  });

  it.each([
    [
      '슬래시 없는 스킴',
      'bad https:fcm.googleapis.com/fcm/send/x end',
      'bad [url] end',
    ],
    ['mailto', 'subject mailto:admin@example.com end', 'subject [url] end'],
    [
      '괄호 안 URL',
      'Key (endpoint)=(https://fcm.googleapis.com/x) exists',
      'Key (endpoint)=([url] exists',
    ],
  ])('%s 도 가린다', (_label, message, expected) => {
    expect(redactSubscriptionValues(message)).toBe(expected);
  });

  it.each([
    'code: 23505 message: duplicate key value violates unique constraint "push_subscriptions_endpoint_key"',
    'invalid input syntax for type bigint: "abc"',
    'relation "push_subscriptions" does not exist',
    'JWT expired',
  ])('일반 오류 문구는 그대로 둔다: %s', (message) => {
    expect(redactSubscriptionValues(message)).toBe(message);
  });
});
