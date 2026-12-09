import { Inject, Injectable } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import { redactSubscriptionValues } from './notifications.repository.js';
import { runWithConcurrency } from './run-with-concurrency.js';

/** 발송 큐 테이블(supabase/migrations/20261212000000_create_push_deliveries.sql) */
export const PUSH_DELIVERIES_TABLE = 'push_deliveries';

/** 보낼 행을 잡는 DB 함수(같은 마이그레이션) */
export const CLAIM_PUSH_DELIVERIES_RPC = 'claim_push_deliveries';

/** 함수가 인자를 거절할 때의 토큰(errcode P0001). 서버는 상수로 부르므로 정상 운영에서는 나오지 않는다. */
export const INVALID_CLAIM_LIMIT = 'INVALID_CLAIM_LIMIT';
export const INVALID_LEASE_SECONDS = 'INVALID_LEASE_SECONDS';

/** 외래 키 위반(없는 브라우저 구독을 가리킴) */
const FOREIGN_KEY_VIOLATION = '23503';

/** 일괄 넣기가 외래 키 위반으로 실패했을 때 한 행씩 다시 넣는 동시 요청 수 */
const ENQUEUE_FALLBACK_CONCURRENCY = 10;

/** 작업자가 잡은 발송 한 건(구독 정보 포함) */
export interface ClaimedDelivery {
  id: number;
  pushSubscriptionId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  /** 서비스 워커가 받는 알림 JSON */
  payload: unknown;
  /** 이번 시도를 포함한 시도 횟수(1부터) */
  attempts: number;
  createdAt: Date;
  /** DB 시각 기준 전달 기한(만든 뒤 1시간)까지 남은 초(0~3600, 내림). 0 이면 기한이 지났다. */
  remainingTtlSeconds: number;
}

/**
 * 결과를 쓸 발송 행. `attempts` 는 잡았을 때의 값이다:
 * 임대가 끝나 다른 작업자가 다시 잡았다면 attempts 가 달라져 이 작업자의 결과는 반영되지 않는다.
 */
export type DeliveryRef = Pick<ClaimedDelivery, 'id' | 'attempts'>;

interface ClaimRow {
  id: number | string;
  push_subscription_id: number | string;
  endpoint: string;
  p256dh: string;
  auth: string;
  payload: unknown;
  attempts: number | string;
  created_at: string;
  remaining_ttl_seconds: number | string;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

/**
 * 발송 큐 저장소 오류. 메시지는 주소·키처럼 보이는 값을 가린 원인이다(호출자가 로그로 남긴다).
 * 요청 처리 중이 아니라(오픈 응답과 별개, 작업자) HTTP 예외로 바꾸지 않는다.
 */
export class PushDeliveryQueueError extends Error {
  constructor(operation: string, error: SupabaseErrorLike) {
    const message =
      error.message === INVALID_CLAIM_LIMIT ||
      error.message === INVALID_LEASE_SECONDS
        ? error.message
        : redactSubscriptionValues(String(error.message));
    super(
      `${PUSH_DELIVERIES_TABLE}.${operation} 실패: code=${error.code ?? '-'} message=${message}`,
    );
    this.name = 'PushDeliveryQueueError';
  }
}

/**
 * 오픈 알림 발송 큐(`push_deliveries`) 저장소.
 * - 넣기: OpenNotificationService 가 대상마다 한 행.
 * - 잡기·결과 쓰기: PushDeliveryWorker. 결과 쓰기는 잡았을 때의 attempts 가 그대로일 때만 반영한다.
 * 오류는 PushDeliveryQueueError 로 던진다(로그는 호출자가 남긴다).
 */
@Injectable()
export class PushDeliveriesRepository {
  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /**
   * 브라우저 구독마다 발송 행을 하나씩 넣는다(같은 payload). 넣은 행 수를 돌려준다.
   * 대상을 고른 뒤 그 사이에 지워진 구독(404·410 만료, 보관 기간 정리)이 있으면 일괄 넣기가
   * 외래 키 위반으로 통째로 실패하므로, 그때만 한 행씩 다시 넣고 지워진 구독은 건너뛴다.
   */
  async enqueue(
    pushSubscriptionIds: readonly number[],
    payload: unknown,
  ): Promise<number> {
    if (pushSubscriptionIds.length === 0) {
      return 0;
    }
    const { error } = await this.client.from(PUSH_DELIVERIES_TABLE).insert(
      pushSubscriptionIds.map((id) => ({
        push_subscription_id: id,
        payload,
      })),
    );
    if (!error) {
      return pushSubscriptionIds.length;
    }
    if (error.code !== FOREIGN_KEY_VIOLATION) {
      throw new PushDeliveryQueueError('enqueue', error);
    }
    let inserted = 0;
    await runWithConcurrency(
      pushSubscriptionIds,
      ENQUEUE_FALLBACK_CONCURRENCY,
      async (id) => {
        const { error: rowError } = await this.client
          .from(PUSH_DELIVERIES_TABLE)
          .insert({ push_subscription_id: id, payload });
        if (!rowError) {
          inserted += 1;
        } else if (rowError.code !== FOREIGN_KEY_VIOLATION) {
          throw new PushDeliveryQueueError('enqueue', rowError);
        }
      },
    );
    return inserted;
  }

  /**
   * 보낼 때가 된 행을 최대 `limit` 개 잡는다(`leaseSeconds` 초 동안 다른 작업자가 잡지 못한다, attempts + 1).
   * 보낼 때가 이른 순이다.
   */
  async claim(limit: number, leaseSeconds: number): Promise<ClaimedDelivery[]> {
    const { data, error } = await this.client.rpc(CLAIM_PUSH_DELIVERIES_RPC, {
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    });
    if (error) {
      throw new PushDeliveryQueueError('claim', error);
    }
    return ((data ?? []) as ClaimRow[]).map((row) => ({
      id: Number(row.id),
      pushSubscriptionId: Number(row.push_subscription_id),
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth,
      payload: row.payload,
      attempts: Number(row.attempts),
      createdAt: new Date(row.created_at),
      remainingTtlSeconds: Number(row.remaining_ttl_seconds),
    }));
  }

  /** 발송 행을 지운다(성공·포기·TTL 지남). 다른 작업자가 다시 잡았으면(attempts 가 다르면) 지우지 않는다. */
  async delete(delivery: DeliveryRef): Promise<void> {
    const { error } = await this.client
      .from(PUSH_DELIVERIES_TABLE)
      .delete()
      .eq('id', delivery.id)
      .eq('attempts', delivery.attempts);
    if (error) {
      throw new PushDeliveryQueueError('delete', error);
    }
  }

  /**
   * 다시 시도하도록 미룬다: `next_attempt_at = nextAttemptAt`, 임대를 푼다(`locked_until = null`).
   * 다른 작업자가 다시 잡았으면(attempts 가 다르면) 바꾸지 않는다.
   */
  async scheduleRetry(
    delivery: DeliveryRef,
    nextAttemptAt: Date,
  ): Promise<void> {
    const { error } = await this.client
      .from(PUSH_DELIVERIES_TABLE)
      .update({
        next_attempt_at: nextAttemptAt.toISOString(),
        locked_until: null,
      })
      .eq('id', delivery.id)
      .eq('attempts', delivery.attempts);
    if (error) {
      throw new PushDeliveryQueueError('scheduleRetry', error);
    }
  }
}
