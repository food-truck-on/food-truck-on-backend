import { Injectable, Logger } from '@nestjs/common';
import { boundingBox, haversineDistanceM } from '../common/geo/distance.js';
import type { PushTarget, TruckOpenedNotice } from './notification.model.js';
import {
  NotificationsRepository,
  redactSubscriptionValues,
} from './notifications.repository.js';
import { PushDeliveriesRepository } from './push-deliveries.repository.js';

/** 주변 구독 반경의 최대값(m). 세션 좌표 기준 이 반경의 경계 상자로 DB 후보를 고른다. */
export const NEARBY_MAX_RADIUS_M = 5000;

/** 알림 내용(서비스 워커가 받는 JSON). 공개 정보만 담는다. */
export interface TruckOpenedPayload {
  type: 'truck_opened';
  food_truck_id: number;
  title: string;
  body: string;
  url: string;
}

export function buildTruckOpenedPayload(
  notice: TruckOpenedNotice,
): TruckOpenedPayload {
  return {
    type: 'truck_opened',
    food_truck_id: notice.foodTruckId,
    title: `${notice.foodTruckName} 오픈`,
    body: notice.locationLabel ?? '',
    url: notice.shareUrl,
  };
}

/** 로그용 오류 설명. 메시지의 주소·키 모양 값은 가린다. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSubscriptionValues(message);
}

/**
 * 트럭 오픈 웹 푸시 알림(STORE-SESSION-2 성공 직후, 응답과 별개로 실행).
 * - 대상: 그 트럭 구독자 + 세션 좌표가 반경 안에 드는 주변 구독자. endpoint 기준 한 번만 보낸다.
 * - 직접 보내지 않고 발송 큐(`push_deliveries`)에 대상마다 한 행씩 넣는다. 발송·재시도·만료 처리는 PushDeliveryWorker 가 한다.
 * - `notifyOpened` 는 거절하지 않는다: 모든 예외를 잡아 로그로만 남긴다. 로그에 endpoint·키 원문은 남기지 않는다.
 */
@Injectable()
export class OpenNotificationService {
  private readonly logger = new Logger(OpenNotificationService.name);

  constructor(
    private readonly notifications: NotificationsRepository,
    private readonly deliveries: PushDeliveriesRepository,
  ) {}

  async notifyOpened(notice: TruckOpenedNotice): Promise<void> {
    try {
      const targets = await this.findTargets(notice);
      const queued =
        targets.length === 0
          ? 0
          : await this.deliveries.enqueue(
              targets.map((target) => target.id),
              buildTruckOpenedPayload(notice),
            );
      this.logger.log(
        `오픈 알림 발송 예약: sessionId=${notice.sessionId} foodTruckId=${notice.foodTruckId} 대상=${targets.length} 예약=${queued}`,
      );
    } catch (error) {
      this.logger.error(
        `오픈 알림 발송 예약 실패: sessionId=${notice.sessionId} ${describeError(error)}`,
      );
    }
  }

  /**
   * 보낼 대상: 트럭 구독 + 반경 안 주변 구독, endpoint 기준 중복 제거(먼저 나온 것을 쓴다).
   * 두 조회는 따로 실패할 수 있다: 하나가 실패해도(로그) 다른 쪽 대상에는 보낸다.
   */
  async findTargets(notice: TruckOpenedNotice): Promise<PushTarget[]> {
    const center = { latitude: notice.latitude, longitude: notice.longitude };
    const [truck, nearby] = await Promise.allSettled([
      this.notifications.findTruckOpenTargets(notice.foodTruckId),
      this.notifications.findNearbyOpenCandidates(
        boundingBox(center, NEARBY_MAX_RADIUS_M),
      ),
    ]);
    const targets: PushTarget[] = [];
    if (truck.status === 'fulfilled') {
      targets.push(...truck.value);
    } else {
      this.logger.error(
        `오픈 알림 트럭 구독 조회 실패: sessionId=${notice.sessionId} ${describeError(truck.reason)}`,
      );
    }
    if (nearby.status === 'fulfilled') {
      for (const candidate of nearby.value) {
        if (haversineDistanceM(center, candidate) <= candidate.radiusM) {
          targets.push(candidate.target);
        }
      }
    } else {
      this.logger.error(
        `오픈 알림 주변 구독 조회 실패: sessionId=${notice.sessionId} ${describeError(nearby.reason)}`,
      );
    }
    const byEndpoint = new Map<string, PushTarget>();
    for (const target of targets) {
      if (!byEndpoint.has(target.endpoint)) {
        byEndpoint.set(target.endpoint, target);
      }
    }
    return [...byEndpoint.values()];
  }
}
