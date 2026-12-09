import { InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MockInstance } from 'vitest';
import { WebPushError } from 'web-push';
import { boundingBox } from '../common/geo/distance.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type {
  NearbyTarget,
  PushTarget,
  TruckOpenedNotice,
} from './notification.model.js';
import type { NotificationsRepository } from './notifications.repository.js';
import {
  NEARBY_MAX_RADIUS_M,
  OPEN_NOTIFICATION_TTL_SECONDS,
  OpenNotificationService,
  PUSH_REQUEST_TIMEOUT_MS,
  PUSH_SEND_CONCURRENCY,
} from './open-notification.service.js';
import type { PushSender } from './push-sender.js';

const VAPID = {
  VAPID_SUBJECT: 'mailto:test@example.com',
  VAPID_PUBLIC_KEY: 'test-public-key',
  VAPID_PRIVATE_KEY: 'test-private-key-do-not-log',
};

const config = new ConfigService(VAPID) as ConfigService<
  EnvironmentVariables,
  true
>;

/** 세션 좌표(서울시청 근처) */
const CENTER = { latitude: 37.5665, longitude: 126.978 };

const notice: TruckOpenedNotice = {
  foodTruckId: 3,
  foodTruckName: '타코야끼 달인',
  sessionId: 10,
  ...CENTER,
  locationLabel: '행복아파트 정문 앞',
  shareUrl: 'https://front.example.com/t/a1b2c3d4e5',
};

function target(id: number, endpoint?: string): PushTarget {
  return {
    id,
    endpoint: endpoint ?? `https://fcm.googleapis.com/fcm/send/token-${id}`,
    p256dh: `p256dh-${id}`,
    auth: `auth-${id}`,
  };
}

/** 세션에서 북쪽으로 `meters` 떨어진 지점의 주변 구독 */
function nearby(id: number, meters: number, radiusM: number): NearbyTarget {
  // 위도 1도 ≈ 111,195m (구 반지름 6,371,008.8m)
  const latitude = CENTER.latitude + meters / 111_195.08;
  return {
    target: target(id),
    latitude,
    longitude: CENTER.longitude,
    radiusM,
  };
}

function setup(
  options: {
    truck?: PushTarget[] | Error;
    nearby?: NearbyTarget[] | Error;
    send?: PushSender['send'];
    deleteError?: Error;
  } = {},
) {
  const settle = <T>(value: T | Error | undefined, fallback: T) =>
    value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value ?? fallback);
  const findTruckOpenTargets = vi.fn(() => settle(options.truck, []));
  const findNearbyOpenCandidates = vi.fn(() => settle(options.nearby, []));
  const deletePushSubscription = vi.fn(() =>
    options.deleteError
      ? Promise.reject(options.deleteError)
      : Promise.resolve(),
  );
  const send = vi.fn<PushSender['send']>(
    options.send ?? (() => Promise.resolve({ statusCode: 201 })),
  );
  const service = new OpenNotificationService(
    {
      findTruckOpenTargets,
      findNearbyOpenCandidates,
      deletePushSubscription,
    } as unknown as NotificationsRepository,
    { send },
    config,
  );
  return {
    service,
    findTruckOpenTargets,
    findNearbyOpenCandidates,
    deletePushSubscription,
    send,
  };
}

const sentEndpoints = (send: ReturnType<typeof setup>['send']) =>
  send.mock.calls.map(([subscription]) => subscription.endpoint);

describe('OpenNotificationService', () => {
  let logs: {
    log: MockInstance<Logger['log']>;
    warn: MockInstance<Logger['warn']>;
    error: MockInstance<Logger['error']>;
  };

  /** 모든 로그 문장(비밀 값·endpoint 원문이 없는지 확인용) */
  const allLogText = () =>
    [...logs.log.mock.calls, ...logs.warn.mock.calls, ...logs.error.mock.calls]
      .map((args) => args.map(String).join(' '))
      .join('\n');

  beforeEach(() => {
    logs = {
      log: vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined),
      warn: vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined),
      error: vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('대상 선정', () => {
    it('트럭 구독을 그 트럭 id 로, 주변 후보를 세션 좌표 기준 최대 반경(5000m) 경계 상자로 조회한다', async () => {
      const { service, findTruckOpenTargets, findNearbyOpenCandidates } =
        setup();

      await service.findTargets(notice);

      expect(findTruckOpenTargets).toHaveBeenCalledWith(3);
      expect(findNearbyOpenCandidates).toHaveBeenCalledWith(
        boundingBox(CENTER, NEARBY_MAX_RADIUS_M),
      );
    });

    it('트럭 구독자는 모두 대상이다', async () => {
      const { service } = setup({ truck: [target(1), target(2)] });

      await expect(service.findTargets(notice)).resolves.toEqual([
        target(1),
        target(2),
      ]);
    });

    it('주변 구독은 세션까지 거리가 반경 이하만 대상이다(경계 포함)', async () => {
      const { service } = setup({
        nearby: [
          nearby(1, 500, 1000), // 안
          nearby(2, 999.9, 1000), // 경계 바로 안
          nearby(3, 1000.5, 1000), // 경계 바로 밖
          nearby(4, 4000, 5000), // 큰 반경 안
          nearby(5, 4000, 3000), // 상자 후보지만 반경 밖
        ],
      });

      const targets = await service.findTargets(notice);

      expect(targets.map((t) => t.id)).toEqual([1, 2, 4]);
    });

    it('경계 상자 후보여도(대각선 모서리) 반경 밖이면 뺀다', async () => {
      const box = boundingBox(CENTER, 1000);
      const corner: NearbyTarget = {
        target: target(9),
        latitude: box.maxLatitude - 1e-7,
        longitude: (box.longitude?.max ?? CENTER.longitude) - 1e-7,
        radiusM: 1000,
      };
      const { service } = setup({ nearby: [corner] });

      await expect(service.findTargets(notice)).resolves.toEqual([]);
    });

    it('같은 endpoint 는 트럭·주변에 겹쳐도 한 번만 대상이다', async () => {
      const shared = target(1);
      const { service } = setup({
        truck: [shared, target(2)],
        nearby: [{ ...nearby(1, 100, 1000), target: shared }],
      });

      const targets = await service.findTargets(notice);

      expect(targets.map((t) => t.endpoint)).toEqual([
        shared.endpoint,
        target(2).endpoint,
      ]);
    });

    it('한 조회가 실패해도 다른 쪽 대상에는 보낸다(실패는 로그)', async () => {
      const { service, send } = setup({
        truck: new InternalServerErrorException(),
        nearby: [nearby(5, 100, 1000)],
      });

      await service.notifyOpened(notice);

      expect(sentEndpoints(send)).toEqual([target(5).endpoint]);
      expect(logs.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('발송', () => {
    it('web-push 옵션(TTL 1시간·타임아웃·VAPID)과 공개 정보만 담은 payload 로 보낸다', async () => {
      const { service, send } = setup({ truck: [target(1)] });

      await service.notifyOpened(notice);

      expect(send).toHaveBeenCalledTimes(1);
      const [subscription, payload, options] = send.mock.calls[0];
      expect(subscription).toEqual({
        endpoint: target(1).endpoint,
        keys: { p256dh: 'p256dh-1', auth: 'auth-1' },
      });
      expect(JSON.parse(payload)).toEqual({
        type: 'truck_opened',
        food_truck_id: 3,
        title: '타코야끼 달인 오픈',
        body: '행복아파트 정문 앞',
        url: 'https://front.example.com/t/a1b2c3d4e5',
      });
      expect(options).toEqual({
        TTL: OPEN_NOTIFICATION_TTL_SECONDS,
        timeout: PUSH_REQUEST_TIMEOUT_MS,
        vapidDetails: {
          subject: VAPID.VAPID_SUBJECT,
          publicKey: VAPID.VAPID_PUBLIC_KEY,
          privateKey: VAPID.VAPID_PRIVATE_KEY,
        },
      });
      expect(OPEN_NOTIFICATION_TTL_SECONDS).toBe(3600);
    });

    it('위치 이름이 없으면 body 는 빈 문자열이다', async () => {
      const { service, send } = setup({ truck: [target(1)] });

      await service.notifyOpened({ ...notice, locationLabel: null });

      expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ body: '' });
    });

    it('대상이 없으면 보내지 않고 요약 로그만 남긴다', async () => {
      const { service, send } = setup();

      await service.notifyOpened(notice);

      expect(send).not.toHaveBeenCalled();
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('대상=0 성공=0 만료 삭제=0 실패=0 건너뜀=0'),
      );
    });

    it.each([404, 410])(
      '푸시 서비스가 %i 이면 그 브라우저 구독을 id 로 지운다(만료)',
      async (statusCode) => {
        const { service, deletePushSubscription } = setup({
          truck: [target(1), target(2)],
          send: (subscription) =>
            subscription.endpoint === target(2).endpoint
              ? Promise.reject(
                  new WebPushError(
                    'Received unexpected response code',
                    statusCode,
                    {},
                    'gone',
                    subscription.endpoint,
                  ),
                )
              : Promise.resolve({}),
        });

        await service.notifyOpened(notice);

        expect(deletePushSubscription).toHaveBeenCalledTimes(1);
        expect(deletePushSubscription).toHaveBeenCalledWith(2);
        expect(logs.log).toHaveBeenCalledWith(
          expect.stringContaining('대상=2 성공=1 만료 삭제=1 실패=0'),
        );
      },
    );

    it('그 밖 실패(429·500·네트워크 오류)는 지우지 않고 로그만 남긴다(endpoint·키 원문 없이 호스트만)', async () => {
      const errors = [
        new WebPushError('Too many', 429, {}, '', target(1).endpoint),
        new WebPushError('Server error', 500, {}, '', target(2).endpoint),
        new Error(`connect ECONNREFUSED ${target(3).endpoint}`),
      ];
      const { service, deletePushSubscription } = setup({
        truck: [target(1), target(2), target(3)],
        send: (subscription) => {
          const index = Number(subscription.endpoint.split('token-')[1]) - 1;
          return Promise.reject(errors[index]);
        },
      });

      await service.notifyOpened(notice);

      expect(deletePushSubscription).not.toHaveBeenCalled();
      expect(logs.warn).toHaveBeenCalledTimes(3);
      expect(logs.warn).toHaveBeenCalledWith(
        expect.stringContaining('host=fcm.googleapis.com status=429'),
      );
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('대상=3 성공=0 만료 삭제=0 실패=3'),
      );
      const text = allLogText();
      for (const id of [1, 2, 3]) {
        expect(text).not.toContain(target(id).endpoint);
        expect(text).not.toContain(`token-${id}`);
        expect(text).not.toContain(`p256dh-${id}`);
        expect(text).not.toContain(`auth-${id}`);
      }
      expect(text).not.toContain(VAPID.VAPID_PRIVATE_KEY);
    });

    it('만료 구독 삭제가 실패해도 다른 대상에는 계속 보내고 실패로 센다', async () => {
      const { service, send } = setup({
        truck: [target(1), target(2)],
        send: (subscription) =>
          subscription.endpoint === target(1).endpoint
            ? Promise.reject(new WebPushError('Gone', 410, {}, '', ''))
            : Promise.resolve({}),
        deleteError: new InternalServerErrorException(),
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();

      expect(send).toHaveBeenCalledTimes(2);
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('성공=1 만료 삭제=0 실패=1'),
      );
    });

    it.each([
      ['http 주소', 'http://fcm.googleapis.com/fcm/send/x'],
      ['허용 목록 밖 호스트', 'https://evil.example.com/push'],
      ['내부망 IP', 'https://169.254.169.254/latest/meta-data'],
      ['포트 지정', 'https://fcm.googleapis.com:8443/fcm/send/x'],
    ])(
      '저장된 endpoint 가 허용 목록 밖이면(%s) 보내지 않고 건너뛴다',
      async (_label, endpoint) => {
        const { service, send } = setup({
          truck: [target(1, endpoint), target(2)],
        });

        await service.notifyOpened(notice);

        expect(sentEndpoints(send)).toEqual([target(2).endpoint]);
        expect(logs.log).toHaveBeenCalledWith(
          expect.stringContaining('대상=2 성공=1 만료 삭제=0 실패=0 건너뜀=1'),
        );
        expect(allLogText()).not.toContain(endpoint);
      },
    );

    it('발송기가 동기 예외를 던져도(잘못된 키) 그 구독만 실패로 세고 나머지는 보낸다', async () => {
      const { service, send } = setup({
        truck: [target(1), target(2)],
        send: (subscription) => {
          if (subscription.endpoint === target(1).endpoint) {
            throw new Error('The subscription p256dh value should be 65 bytes');
          }
          return Promise.resolve({});
        },
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();

      expect(send).toHaveBeenCalledTimes(2);
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('성공=1 만료 삭제=0 실패=1'),
      );
    });

    it(`동시에 ${PUSH_SEND_CONCURRENCY}개를 넘겨 보내지 않고, 모두 보낸다`, async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const targets = Array.from({ length: 35 }, (_, i) => target(i + 1));
      const { service, send } = setup({
        truck: targets,
        send: async () => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 1));
          inFlight -= 1;
          return {};
        },
      });

      await service.notifyOpened(notice);

      expect(send).toHaveBeenCalledTimes(35);
      expect(maxInFlight).toBe(PUSH_SEND_CONCURRENCY);
    });
  });

  describe('예외 격리', () => {
    it('두 조회가 모두 실패해도 거절하지 않는다', async () => {
      const { service, send } = setup({
        truck: new Error('db down'),
        nearby: new Error('db down'),
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();
      expect(send).not.toHaveBeenCalled();
    });

    it('예상하지 못한 예외(설정 읽기 실패 등)도 잡아서 로그만 남긴다', async () => {
      const { service } = setup({ truck: [target(1)] });
      vi.spyOn(config, 'get').mockImplementation(() => {
        throw new Error('config broken');
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('오픈 알림 발송 중단: sessionId=10'),
      );
    });
  });
});
