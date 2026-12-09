import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WebPushError, type RequestOptions } from 'web-push';
import { boundingBox, haversineDistanceM } from '../common/geo/distance.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { PushTarget, TruckOpenedNotice } from './notification.model.js';
import {
  NotificationsRepository,
  redactSubscriptionValues,
} from './notifications.repository.js';
import { PUSH_SENDER, type PushSender } from './push-sender.js';
import { isAllowedPushEndpoint } from './push-subscription-format.js';
import { runWithConcurrency } from './run-with-concurrency.js';

/** 주변 구독 반경의 최대값(m). 세션 좌표 기준 이 반경의 경계 상자로 DB 후보를 고른다. */
export const NEARBY_MAX_RADIUS_M = 5000;

/** 푸시 서비스가 알림을 보관하는 시간(초). 1시간 안에 전달하지 못하면 버린다(오픈 소식은 금방 낡는다). */
export const OPEN_NOTIFICATION_TTL_SECONDS = 3600;

/** 푸시 서비스 요청 소켓 타임아웃(ms) */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;

/** 동시에 보내는 최대 요청 수 */
export const PUSH_SEND_CONCURRENCY = 10;

/** 구독이 만료됐다는 푸시 서비스 응답(Not Found, Gone). 이 구독은 지운다. */
const EXPIRED_STATUS_CODES: readonly number[] = [404, 410];

/** 알림 내용(서비스 워커가 받는 JSON). 공개 정보만 담는다. */
export interface TruckOpenedPayload {
  type: 'truck_opened';
  food_truck_id: number;
  title: string;
  body: string;
  url: string;
}

/** 발송 결과 집계(요약 로그용) */
export interface OpenNotificationSummary {
  targets: number;
  sent: number;
  expired: number;
  failed: number;
  skipped: number;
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

/** 로그용 오류 설명. 메시지의 주소·키 모양 값은 가린다(`WebPushError` 의 body·endpoint 는 남기지 않는다). */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSubscriptionValues(message);
}

/**
 * 트럭 오픈 웹 푸시 알림(STORE-SESSION-2 성공 직후, 응답과 별개로 실행).
 * - 대상: 그 트럭 구독자 + 세션 좌표가 반경 안에 드는 주변 구독자. endpoint 기준 한 번만 보낸다.
 * - 발송: `PUSH_SENDER`(기본 web-push), TTL 1시간, 동시 `PUSH_SEND_CONCURRENCY` 개.
 * - 404·410 이면 구독을 지운다(만료). 그 밖 실패는 로그만 남긴다.
 * - `notifyOpened` 는 거절하지 않는다: 모든 예외를 잡아 로그로만 남긴다. 로그에 endpoint·키 원문은 남기지 않는다.
 */
@Injectable()
export class OpenNotificationService {
  private readonly logger = new Logger(OpenNotificationService.name);

  constructor(
    private readonly notifications: NotificationsRepository,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async notifyOpened(notice: TruckOpenedNotice): Promise<void> {
    try {
      const summary = await this.send(notice);
      this.logger.log(
        `오픈 알림 발송 완료: sessionId=${notice.sessionId} foodTruckId=${notice.foodTruckId} 대상=${summary.targets} 성공=${summary.sent} 만료 삭제=${summary.expired} 실패=${summary.failed} 건너뜀=${summary.skipped}`,
      );
    } catch (error) {
      this.logger.error(
        `오픈 알림 발송 중단: sessionId=${notice.sessionId} ${describeError(error)}`,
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

  private async send(
    notice: TruckOpenedNotice,
  ): Promise<OpenNotificationSummary> {
    const targets = await this.findTargets(notice);
    const summary: OpenNotificationSummary = {
      targets: targets.length,
      sent: 0,
      expired: 0,
      failed: 0,
      skipped: 0,
    };
    if (targets.length === 0) {
      return summary;
    }
    const payload = JSON.stringify(buildTruckOpenedPayload(notice));
    const options = this.requestOptions();
    await runWithConcurrency(targets, PUSH_SEND_CONCURRENCY, async (target) => {
      const outcome = await this.sendOne(target, payload, options);
      summary[outcome] += 1;
    });
    return summary;
  }

  private requestOptions(): RequestOptions {
    return {
      TTL: OPEN_NOTIFICATION_TTL_SECONDS,
      timeout: PUSH_REQUEST_TIMEOUT_MS,
      vapidDetails: {
        subject: this.config.get('VAPID_SUBJECT', { infer: true }),
        publicKey: this.config.get('VAPID_PUBLIC_KEY', { infer: true }),
        privateKey: this.config.get('VAPID_PRIVATE_KEY', { infer: true }),
      },
    };
  }

  /** 한 구독에 보낸다. 예외를 밖으로 던지지 않는다(결과 종류만 돌려준다). */
  private async sendOne(
    target: PushTarget,
    payload: string,
    options: RequestOptions,
  ): Promise<'sent' | 'expired' | 'failed' | 'skipped'> {
    // 저장할 때 검사했지만, DB 가 오염돼도 임의 주소로 요청하지 않게(SSRF) 보내기 직전에 다시 확인한다.
    if (!isAllowedPushEndpoint(target.endpoint)) {
      this.logger.warn(
        `오픈 알림 건너뜀: 허용되지 않은 endpoint (subscriptionId=${target.id})`,
      );
      return 'skipped';
    }
    const host = new URL(target.endpoint).hostname;
    try {
      // 잘못된 키면 sender 가 동기 예외를 던질 수 있다. try 안에서 부르므로 이 구독만 실패로 센다.
      await this.sender.send(
        {
          endpoint: target.endpoint,
          keys: { p256dh: target.p256dh, auth: target.auth },
        },
        payload,
        options,
      );
      return 'sent';
    } catch (error) {
      const statusCode =
        error instanceof WebPushError ? error.statusCode : undefined;
      if (
        statusCode !== undefined &&
        EXPIRED_STATUS_CODES.includes(statusCode)
      ) {
        return this.removeExpired(target, host, statusCode);
      }
      this.logger.warn(
        `오픈 알림 실패: subscriptionId=${target.id} host=${host} status=${statusCode ?? '-'} ${describeError(error)}`,
      );
      return 'failed';
    }
  }

  private async removeExpired(
    target: PushTarget,
    host: string,
    statusCode: number,
  ): Promise<'expired' | 'failed'> {
    try {
      await this.notifications.deletePushSubscription(target.id);
      return 'expired';
    } catch (error) {
      this.logger.error(
        `만료 구독 삭제 실패: subscriptionId=${target.id} host=${host} status=${statusCode} ${describeError(error)}`,
      );
      return 'failed';
    }
  }
}
