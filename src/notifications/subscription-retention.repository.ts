import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import { redactSubscriptionValues } from './notifications.repository.js';

/** DB 함수 이름(supabase/migrations/20261211000000_create_purge_stale_subscriptions.sql) */
export const PURGE_STALE_SUBSCRIPTIONS_RPC = 'purge_stale_subscriptions';

/** 정리 한 번에 지운 행 수 */
export interface PurgeResult {
  /** 지운 주변 구독(nearby_open_subscriptions) 수 */
  nearbyDeleted: number;
  /** 지운 브라우저 구독(push_subscriptions, 트럭·주변 구독이 하나도 없던 것) 수 */
  pushDeleted: number;
}

interface PurgeRow {
  nearby_deleted: number | string;
  push_deleted: number | string;
}

/** 함수가 p_days 를 거절할 때의 토큰(errcode P0001). 서버가 1~3650 으로 검증해 넘기므로 정상 운영에서는 나오지 않는다. */
export const INVALID_RETENTION_DAYS = 'INVALID_RETENTION_DAYS';

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

/** 정리 RPC 가 실패했다. 원인은 이미 로그에 남겼다(요청 처리 중이 아니라 HTTP 예외로 바꾸지 않는다). */
export class SubscriptionPurgeError extends Error {
  constructor() {
    super(`${PURGE_STALE_SUBSCRIPTIONS_RPC} 실패`);
    this.name = 'SubscriptionPurgeError';
  }
}

/**
 * 오래된 알림 구독 정리 저장소. DB 함수 `purge_stale_subscriptions` 한 번(= 트랜잭션 하나)으로
 * 보관 일수가 지난 주변 구독과, 그 뒤 어디에도 쓰이지 않는 오래된 브라우저 구독을 지운다.
 */
@Injectable()
export class SubscriptionRetentionRepository {
  private readonly logger = new Logger(SubscriptionRetentionRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /**
   * 마지막 갱신 뒤 `days` 일이 지난 구독을 지우고 지운 수를 돌려준다.
   * 오류(DB 오류, `INVALID_RETENTION_DAYS`, 결과 행 없음)는 원문을 로그로만 남기고 SubscriptionPurgeError 를 던진다.
   */
  async purgeStaleSubscriptions(days: number): Promise<PurgeResult> {
    const { data, error } = await this.client.rpc(
      PURGE_STALE_SUBSCRIPTIONS_RPC,
      { p_days: days },
    );
    if (error) {
      throw this.fail(error);
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      PurgeRow | null | undefined;
    if (!row) {
      throw this.fail({ message: '결과 행이 없음' });
    }
    return {
      nearbyDeleted: Number(row.nearby_deleted),
      pushDeleted: Number(row.push_deleted),
    };
  }

  /** 알려진 거절 토큰은 그대로, 그 밖의 메시지는 주소·키처럼 보이는 값을 가려 로그로 남긴다. */
  private fail(error: SupabaseErrorLike): SubscriptionPurgeError {
    const message =
      error.message === INVALID_RETENTION_DAYS
        ? INVALID_RETENTION_DAYS
        : redactSubscriptionValues(String(error.message));
    this.logger.error(
      `${PURGE_STALE_SUBSCRIPTIONS_RPC} 실패: code=${error.code ?? '-'} message=${message}`,
    );
    return new SubscriptionPurgeError();
  }
}
