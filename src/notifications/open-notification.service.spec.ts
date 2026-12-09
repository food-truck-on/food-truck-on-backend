import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { boundingBox } from '../common/geo/distance.js';
import type {
  NearbyTarget,
  PushTarget,
  TruckOpenedNotice,
} from './notification.model.js';
import type { NotificationsRepository } from './notifications.repository.js';
import {
  NEARBY_MAX_RADIUS_M,
  OpenNotificationService,
} from './open-notification.service.js';
import {
  PushDeliveryQueueError,
  type PushDeliveriesRepository,
} from './push-deliveries.repository.js';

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
    enqueue?: PushDeliveriesRepository['enqueue'];
  } = {},
) {
  const settle = <T>(value: T | Error | undefined, fallback: T) =>
    value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value ?? fallback);
  const findTruckOpenTargets = vi.fn(() => settle(options.truck, []));
  const findNearbyOpenCandidates = vi.fn(() => settle(options.nearby, []));
  const deletePushSubscription = vi.fn(() => Promise.resolve());
  const enqueue = vi.fn<PushDeliveriesRepository['enqueue']>(
    options.enqueue ?? ((ids) => Promise.resolve(ids.length)),
  );
  const service = new OpenNotificationService(
    {
      findTruckOpenTargets,
      findNearbyOpenCandidates,
      deletePushSubscription,
    } as unknown as NotificationsRepository,
    { enqueue } as unknown as PushDeliveriesRepository,
  );
  return {
    service,
    findTruckOpenTargets,
    findNearbyOpenCandidates,
    deletePushSubscription,
    enqueue,
  };
}

/** 큐에 넣은 구독 id */
const queuedIds = (enqueue: ReturnType<typeof setup>['enqueue']) =>
  enqueue.mock.calls.flatMap(([ids]) => ids);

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
      const { service, enqueue } = setup({
        truck: new InternalServerErrorException(),
        nearby: [nearby(5, 100, 1000)],
      });

      await service.notifyOpened(notice);

      expect(queuedIds(enqueue)).toEqual([5]);
      expect(logs.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('발송 예약', () => {
    it('대상 구독 id 를 공개 정보만 담은 payload 와 함께 한 번에 큐에 넣고 바로 보내지 않는다', async () => {
      const { service, enqueue, deletePushSubscription } = setup({
        truck: [target(1), target(2)],
        nearby: [nearby(3, 100, 1000)],
      });

      await service.notifyOpened(notice);

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith([1, 2, 3], {
        type: 'truck_opened',
        food_truck_id: 3,
        title: '타코야끼 달인 오픈',
        body: '행복아파트 정문 앞',
        url: 'https://front.example.com/t/a1b2c3d4e5',
      });
      expect(deletePushSubscription).not.toHaveBeenCalled();
      expect(logs.log).toHaveBeenCalledWith(
        '오픈 알림 발송 예약: sessionId=10 foodTruckId=3 대상=3 예약=3',
      );
    });

    it('위치 이름이 없으면 body 는 빈 문자열이다', async () => {
      const { service, enqueue } = setup({ truck: [target(1)] });

      await service.notifyOpened({ ...notice, locationLabel: null });

      expect(enqueue.mock.calls[0][1]).toMatchObject({ body: '' });
    });

    it('대상이 없으면 큐에 넣지 않고 요약 로그만 남긴다', async () => {
      const { service, enqueue } = setup();

      await service.notifyOpened(notice);

      expect(enqueue).not.toHaveBeenCalled();
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('대상=0 예약=0'),
      );
    });

    it('넣다가 지워진 구독을 건너뛰었으면 넣은 수를 로그로 남긴다', async () => {
      const { service } = setup({
        truck: [target(1), target(2)],
        enqueue: () => Promise.resolve(1),
      });

      await service.notifyOpened(notice);

      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('대상=2 예약=1'),
      );
    });

    it('큐에 넣기가 실패해도 거절하지 않고, endpoint·키 원문 없이 로그만 남긴다', async () => {
      const { service } = setup({
        truck: [target(1)],
        enqueue: () =>
          Promise.reject(
            new PushDeliveryQueueError('enqueue', {
              code: '08006',
              message: `connection lost ${target(1).endpoint}`,
            }),
          ),
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();

      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('오픈 알림 발송 예약 실패: sessionId=10'),
      );
      const text = allLogText();
      expect(text).toContain('code=08006');
      expect(text).not.toContain(target(1).endpoint);
      expect(text).not.toContain('token-1');
    });
  });

  describe('예외 격리', () => {
    it('두 조회가 모두 실패해도 거절하지 않는다', async () => {
      const { service, enqueue } = setup({
        truck: new Error('db down'),
        nearby: new Error('db down'),
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('예상하지 못한 동기 예외도 잡아서 로그만 남긴다', async () => {
      const { service, enqueue } = setup({ truck: [target(1)] });
      enqueue.mockImplementation(() => {
        throw new Error('unexpected');
      });

      await expect(service.notifyOpened(notice)).resolves.toBeUndefined();
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('오픈 알림 발송 예약 실패: sessionId=10'),
      );
    });
  });
});
