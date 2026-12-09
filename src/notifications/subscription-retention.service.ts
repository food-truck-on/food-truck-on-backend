import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { redactSubscriptionValues } from './notifications.repository.js';
import {
  SubscriptionPurgeError,
  SubscriptionRetentionRepository,
} from './subscription-retention.repository.js';

/** 정리 주기: 24시간 */
export const SUBSCRIPTION_RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * 오래된 알림 구독 정리 작업. 마지막 갱신 뒤 `NEARBY_SUBSCRIPTION_RETENTION_DAYS`(기본 90)일이 지난
 * 주변 구독과, 그 뒤 트럭·주변 구독이 하나도 없는 오래된 브라우저 구독을 지운다(트럭 구독은 지우지 않는다).
 *
 * - `start()` 를 부르면 바로 한 번 돌고, 그 뒤 24시간마다 돈다. main.ts 가 서버를 띄운 뒤 부른다.
 *   (모듈 수명 주기 훅에서 시작하지 않아, AppModule 을 띄우는 e2e·테스트에서는 타이머가 돌지 않고 Supabase 도 부르지 않는다.)
 * - 이전 실행이 아직 끝나지 않았으면 이번 실행은 건너뛴다(중복 방지).
 * - 실패는 로그만 남긴다(서버를 멈추지 않는다). 다음 주기에 다시 시도한다.
 * - 타이머는 unref 라 이 작업 때문에 프로세스가 끝나지 않는 일은 없다. app.close()(onModuleDestroy) 때 해제한다. 신호로 끝날 때는 unref 라 종료를 막지 않는다.
 * - 서버가 여러 대면 각자 돈다. 같은 조건의 delete 라 겹쳐도 결과는 같다(한쪽이 0개를 지움).
 */
@Injectable()
export class SubscriptionRetentionService implements OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionRetentionService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly retention: SubscriptionRetentionRepository,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** 바로 한 번 정리하고 24시간마다 반복한다. 이미 시작했으면 아무것도 하지 않는다. */
  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, SUBSCRIPTION_RETENTION_INTERVAL_MS);
    this.timer.unref();
    void this.runOnce();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * 정리를 한 번 한다. 이미 도는 중이면 건너뛴다. 예외를 밖으로 던지지 않는다.
   * (주기 실행에서 부르고, 테스트에서 직접 부른다.)
   */
  async runOnce(): Promise<void> {
    if (this.running !== null) {
      this.logger.warn('이전 구독 정리가 아직 끝나지 않아 이번 실행을 건너뜀');
      return;
    }
    this.running = this.purge();
    try {
      await this.running;
    } finally {
      this.running = null;
    }
  }

  private async purge(): Promise<void> {
    const days = this.config.get('NEARBY_SUBSCRIPTION_RETENTION_DAYS', {
      infer: true,
    });
    try {
      const result = await this.retention.purgeStaleSubscriptions(days);
      this.logger.log(
        `오래된 구독 정리(보관 ${days}일): 주변 구독 ${result.nearbyDeleted}개, 브라우저 구독 ${result.pushDeleted}개 삭제`,
      );
    } catch (error) {
      // 저장소 오류(SubscriptionPurgeError)는 원인을 저장소가 이미 로그로 남겼다.
      // 그 밖의 예외(네트워크 오류 등)는 메시지를 남기되 주소·키처럼 보이는 값은 가린다.
      const detail =
        error instanceof SubscriptionPurgeError
          ? ''
          : `: ${redactSubscriptionValues(error instanceof Error ? error.message : String(error))}`;
      this.logger.error(
        `오래된 구독 정리 실패(다음 주기에 다시 시도)${detail}`,
      );
    }
  }
}
