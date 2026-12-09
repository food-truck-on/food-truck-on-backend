import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WebPushError, type RequestOptions } from 'web-push';
import type { EnvironmentVariables } from '../config/env.validation.js';
import {
  NotificationsRepository,
  redactSubscriptionValues,
} from './notifications.repository.js';
import {
  type ClaimedDelivery,
  PushDeliveriesRepository,
} from './push-deliveries.repository.js';
import { PUSH_SENDER, type PushSender } from './push-sender.js';
import { isAllowedPushEndpoint } from './push-subscription-format.js';
import { runWithConcurrency } from './run-with-concurrency.js';

/** 큐를 확인하는 주기(ms) */
export const PUSH_DELIVERY_POLL_INTERVAL_MS = 2000;

/** 한 번에 잡는 발송 수 */
export const PUSH_DELIVERY_BATCH_SIZE = 50;

/**
 * 잡은 발송을 다른 작업자가 잡지 못하는 시간(초). 한 배치의 최악 시간
 * (50건 ÷ 동시 10 × 요청 타임아웃 10초 = 50초)보다 넉넉히(두 배 이상) 길게 둔다. 이 안에 결과를 쓰지 못하면(서버 종료 등) 다른 작업자가 다시 잡는다.
 */
export const PUSH_DELIVERY_LEASE_SECONDS = 120;

/** 한 틱에 이어서 처리하는 최대 배치 수(큐가 가득 차 있을 때). 다음 틱에서 이어간다. */
export const PUSH_DELIVERY_MAX_BATCHES_PER_TICK = 20;

/** 한 발송의 최대 시도 횟수 */
export const PUSH_DELIVERY_MAX_ATTEMPTS = 3;

/** 실패 뒤 다시 시도할 때까지 기다리는 시간(ms): 1차 실패 30초, 2차 실패 2분 */
export const PUSH_DELIVERY_RETRY_DELAYS_MS: readonly number[] = [
  30_000, 120_000,
];

/** 종료할 때 진행 중인 배치를 기다리는 최대 시간(ms). 넘으면 남은 발송은 임대가 끝난 뒤 다른(다음) 서버가 이어서 한다. */
export const PUSH_DELIVERY_SHUTDOWN_WAIT_MS = 5000;

/**
 * 알림을 전달할 수 있는 시간(초). 오픈 뒤(발송 행을 만든 뒤) 1시간이 지나면 보내지 않고 버린다(오픈 소식은 금방 낡는다).
 * 보낼 때 푸시 서비스 TTL 은 남은 시간이라, 오픈 뒤 1시간이 지나면 푸시 서비스도 버린다.
 * 남은 시간은 claim 이 DB 시각으로 계산해 준다(`remaining_ttl_seconds`, 마이그레이션의 1시간과 같은 값). 서버·DB 시계 차이가 끼지 않는다.
 */
export const OPEN_NOTIFICATION_TTL_SECONDS = 3600;

/** 푸시 서비스 요청 소켓 타임아웃(ms) */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;

/** 동시에 보내는 최대 요청 수 */
export const PUSH_SEND_CONCURRENCY = 10;

/** 구독이 만료됐다는 푸시 서비스 응답(Not Found, Gone). 이 구독은 지운다. */
const EXPIRED_STATUS_CODES: readonly number[] = [404, 410];

/**
 * 한 발송의 결과
 * - sent: 보냄(행 삭제) · expired: 404·410 이라 구독 삭제(행도 cascade 삭제)
 * - retried: 다시 시도 예약 · gaveUp: 시도 횟수를 다 써서 포기(행 삭제)
 * - stale: 1시간이 지나 보내지 않음(행 삭제) · skipped: 허용 목록 밖 endpoint 라 보내지 않음(행 삭제)
 * - error: 결과를 큐에 쓰지 못함(행은 임대가 끝난 뒤 다시 잡힌다)
 */
export type DeliveryOutcome =
  'sent' | 'expired' | 'retried' | 'gaveUp' | 'stale' | 'skipped' | 'error';

export type DeliveryBatchSummary = Record<DeliveryOutcome, number> & {
  claimed: number;
};

function emptySummary(): DeliveryBatchSummary {
  return {
    claimed: 0,
    sent: 0,
    expired: 0,
    retried: 0,
    gaveUp: 0,
    stale: 0,
    skipped: 0,
    error: 0,
  };
}

/** 로그용 오류 설명. 메시지의 주소·키 모양 값은 가린다(`WebPushError` 의 body·endpoint 는 남기지 않는다). */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSubscriptionValues(message);
}

/**
 * 오픈 알림 발송 작업자. `push_deliveries` 큐에서 발송을 잡아 웹 푸시로 보낸다(API_SPEC 7장 "오픈 알림 발송").
 *
 * - `start()` 를 부르면 바로 한 번 돌고, 그 뒤 2초마다 돈다. main.ts 가 서버를 띄운 뒤 부른다
 *   (모듈 수명 주기 훅에서 시작하지 않아, AppModule 을 띄우는 e2e·테스트에서는 돌지 않는다. 테스트는 `runOnce()` 를 직접 부른다).
 * - 한 번에 50개를 120초 임대로 잡아 동시 10개씩 보낸다. 잡은 수가 50개면(큐가 밀려 있으면) 바로 다음 배치를 잡는다(한 틱에 최대 20배치).
 * - 결과: 성공 → 행 삭제 / 404·410 → 브라우저 구독 삭제(행도 cascade) / 그 밖 실패 → 3번째 시도 전이면 30초·2분 뒤로 미루고,
 *   3번째 시도도 실패하면 삭제(포기) / 만든 지 1시간 지남 → 보내지 않고 삭제 / 허용 목록 밖 endpoint → 보내지 않고 삭제.
 * - 서버 여러 대: claim 이 `for update skip locked` + 임대라 같은 행을 동시에 잡지 않는다.
 *   서버가 중간에 죽으면 임대(120초)가 끝난 뒤 다른 서버나 재시작한 서버가 다시 잡는다(그 시도도 횟수에 들어간다).
 * - 이전 실행이 아직 끝나지 않았으면 이번 틱은 건너뛴다(중복 방지).
 * - 예외는 로그만 남긴다(서버를 멈추지 않는다). 로그에 endpoint·키 원문은 남기지 않는다(발송 id·구독 id·호스트만).
 * - 종료(app.close(), 신호는 main.ts 의 enableShutdownHooks)할 때 타이머를 해제하고 진행 중인 배치를 최대 5초 기다린다.
 */
@Injectable()
export class PushDeliveryWorker implements OnModuleDestroy {
  private readonly logger = new Logger(PushDeliveryWorker.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private stopping = false;
  /** 큐 확인이 연달아 실패하는 중인지(2초마다 같은 오류 로그를 쌓지 않는다) */
  private claimFailing = false;

  constructor(
    private readonly deliveries: PushDeliveriesRepository,
    private readonly notifications: NotificationsRepository,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** 바로 한 번 돌고 2초마다 반복한다. 이미 시작했거나 종료 중이면 아무것도 하지 않는다. */
  start(): void {
    if (this.timer !== null || this.stopping) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, PUSH_DELIVERY_POLL_INTERVAL_MS);
    this.timer.unref();
    void this.runOnce();
  }

  /** 타이머를 해제하고 진행 중인 배치를 최대 `PUSH_DELIVERY_SHUTDOWN_WAIT_MS` 기다린다. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const running = this.running;
    if (running === null) {
      return;
    }
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      waitTimer = setTimeout(
        () => resolve('timeout'),
        PUSH_DELIVERY_SHUTDOWN_WAIT_MS,
      );
      waitTimer.unref();
    });
    try {
      const result = await Promise.race([
        running.then(() => 'done' as const),
        timedOut,
      ]);
      if (result === 'timeout') {
        this.logger.warn(
          `종료 대기 ${PUSH_DELIVERY_SHUTDOWN_WAIT_MS}ms 안에 발송 배치가 끝나지 않음(남은 발송은 임대가 끝난 뒤 다시 처리)`,
        );
      }
    } finally {
      clearTimeout(waitTimer);
    }
  }

  /**
   * 큐를 한 번 처리한다(가득 찬 배치면 이어서 최대 20배치). 이미 도는 중이면 건너뛴다. 예외를 밖으로 던지지 않는다.
   * (주기 실행에서 부르고, 테스트에서 직접 부른다.)
   */
  async runOnce(): Promise<void> {
    if (this.running !== null) {
      return;
    }
    this.running = this.drain();
    try {
      await this.running;
    } finally {
      this.running = null;
    }
  }

  private async drain(): Promise<void> {
    for (
      let batch = 0;
      batch < PUSH_DELIVERY_MAX_BATCHES_PER_TICK && !this.stopping;
      batch += 1
    ) {
      const claimed = await this.processBatch();
      if (claimed < PUSH_DELIVERY_BATCH_SIZE) {
        return;
      }
    }
  }

  /** 한 배치를 잡아 보낸다. 잡은 수를 돌려준다(실패하면 0). */
  private async processBatch(): Promise<number> {
    let claimed: ClaimedDelivery[];
    try {
      claimed = await this.deliveries.claim(
        PUSH_DELIVERY_BATCH_SIZE,
        PUSH_DELIVERY_LEASE_SECONDS,
      );
    } catch (error) {
      if (!this.claimFailing) {
        this.logger.error(
          `발송 큐 확인 실패(복구될 때까지 다시 남기지 않음): ${describeError(error)}`,
        );
      }
      this.claimFailing = true;
      return 0;
    }
    if (this.claimFailing) {
      this.claimFailing = false;
      this.logger.log('발송 큐 확인 복구');
    }
    if (claimed.length === 0) {
      return 0;
    }
    const summary = emptySummary();
    summary.claimed = claimed.length;
    try {
      const options = this.baseOptions();
      await runWithConcurrency(
        claimed,
        PUSH_SEND_CONCURRENCY,
        async (delivery) => {
          summary[await this.deliver(delivery, options)] += 1;
        },
      );
    } catch (error) {
      // 설정 읽기 실패처럼 배치 전체가 멈춘 경우. 남은 행은 임대가 끝난 뒤 다시 잡힌다.
      this.logger.error(`발송 배치 중단: ${describeError(error)}`);
    }
    this.logger.log(
      `오픈 알림 발송: 잡음=${summary.claimed} 성공=${summary.sent} 만료 삭제=${summary.expired} 재시도 예약=${summary.retried} 포기=${summary.gaveUp} 기한 지남=${summary.stale} 건너뜀=${summary.skipped} 오류=${summary.error}`,
    );
    return claimed.length;
  }

  private baseOptions(): Omit<RequestOptions, 'TTL'> {
    return {
      timeout: PUSH_REQUEST_TIMEOUT_MS,
      vapidDetails: {
        subject: this.config.get('VAPID_SUBJECT', { infer: true }),
        publicKey: this.config.get('VAPID_PUBLIC_KEY', { infer: true }),
        privateKey: this.config.get('VAPID_PRIVATE_KEY', { infer: true }),
      },
    };
  }

  /** 한 발송을 처리한다. 예외를 밖으로 던지지 않는다(결과 종류만 돌려준다). */
  private async deliver(
    delivery: ClaimedDelivery,
    baseOptions: Omit<RequestOptions, 'TTL'>,
  ): Promise<DeliveryOutcome> {
    const label = `deliveryId=${delivery.id} subscriptionId=${delivery.pushSubscriptionId}`;
    // 이전 작업자가 마지막 시도 중에 멈춰(임대 만료) 다시 잡힌 행: 시도 횟수를 이미 다 썼다.
    if (delivery.attempts > PUSH_DELIVERY_MAX_ATTEMPTS) {
      this.logger.warn(
        `오픈 알림 포기: ${label} 시도 ${PUSH_DELIVERY_MAX_ATTEMPTS}회를 넘김`,
      );
      return this.remove(delivery, 'gaveUp', label);
    }
    // DB 가 계산한 남은 시간. 혹시 범위를 벗어난 값이 와도 1시간을 넘겨 주지 않는다.
    const remainingTtl = Math.min(
      OPEN_NOTIFICATION_TTL_SECONDS,
      Math.floor(delivery.remainingTtlSeconds),
    );
    if (!(remainingTtl > 0)) {
      return this.remove(delivery, 'stale', label);
    }
    // 저장할 때 검사했지만, DB 가 오염돼도 임의 주소로 요청하지 않게(SSRF) 보내기 직전에 다시 확인한다.
    // 다시 시도해도 결과가 같으므로 행을 지운다.
    if (!isAllowedPushEndpoint(delivery.endpoint)) {
      this.logger.warn(`오픈 알림 건너뜀: 허용되지 않은 endpoint (${label})`);
      return this.remove(delivery, 'skipped', label);
    }
    const host = new URL(delivery.endpoint).hostname;
    try {
      // 잘못된 키면 sender 가 동기 예외를 던질 수 있다. try 안에서 부르므로 이 발송만 실패로 센다.
      await this.sender.send(
        {
          endpoint: delivery.endpoint,
          keys: { p256dh: delivery.p256dh, auth: delivery.auth },
        },
        JSON.stringify(delivery.payload),
        { ...baseOptions, TTL: remainingTtl },
      );
    } catch (error) {
      const statusCode =
        error instanceof WebPushError ? error.statusCode : undefined;
      if (
        statusCode !== undefined &&
        EXPIRED_STATUS_CODES.includes(statusCode)
      ) {
        return this.removeExpired(delivery, label, host, statusCode);
      }
      this.logger.warn(
        `오픈 알림 실패: ${label} 시도=${delivery.attempts}/${PUSH_DELIVERY_MAX_ATTEMPTS} host=${host} status=${statusCode ?? '-'} ${describeError(error)}`,
      );
      return this.retryOrGiveUp(delivery, label);
    }
    return this.remove(delivery, 'sent', label);
  }

  /** 404·410: 브라우저 구독을 지운다(트럭·주변 구독과 이 발송 행도 cascade 로 지워진다). 실패하면 일반 실패처럼 다시 시도한다. */
  private async removeExpired(
    delivery: ClaimedDelivery,
    label: string,
    host: string,
    statusCode: number,
  ): Promise<DeliveryOutcome> {
    try {
      await this.notifications.deletePushSubscription(
        delivery.pushSubscriptionId,
      );
      return 'expired';
    } catch (error) {
      this.logger.error(
        `만료 구독 삭제 실패: ${label} host=${host} status=${statusCode} ${describeError(error)}`,
      );
      return this.retryOrGiveUp(delivery, label);
    }
  }

  private async retryOrGiveUp(
    delivery: ClaimedDelivery,
    label: string,
  ): Promise<DeliveryOutcome> {
    if (delivery.attempts >= PUSH_DELIVERY_MAX_ATTEMPTS) {
      this.logger.warn(
        `오픈 알림 포기: ${label} 시도 ${PUSH_DELIVERY_MAX_ATTEMPTS}회 모두 실패`,
      );
      return this.remove(delivery, 'gaveUp', label);
    }
    const delay =
      PUSH_DELIVERY_RETRY_DELAYS_MS[delivery.attempts - 1] ??
      PUSH_DELIVERY_RETRY_DELAYS_MS[PUSH_DELIVERY_RETRY_DELAYS_MS.length - 1];
    try {
      await this.deliveries.scheduleRetry(
        delivery,
        new Date(Date.now() + delay),
      );
      return 'retried';
    } catch (error) {
      this.logger.error(
        `재시도 예약 실패(임대가 끝난 뒤 다시 처리): ${label} ${describeError(error)}`,
      );
      return 'error';
    }
  }

  private async remove(
    delivery: ClaimedDelivery,
    outcome: DeliveryOutcome,
    label: string,
  ): Promise<DeliveryOutcome> {
    try {
      await this.deliveries.delete(delivery);
      return outcome;
    } catch (error) {
      this.logger.error(
        `발송 행 삭제 실패(임대가 끝난 뒤 다시 처리): ${label} ${describeError(error)}`,
      );
      return 'error';
    }
  }
}
