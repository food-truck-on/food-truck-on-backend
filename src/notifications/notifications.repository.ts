import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type {
  NearbyArea,
  PushSubscriptionInput,
} from './notification.model.js';

export const PUSH_SUBSCRIPTIONS_TABLE = 'push_subscriptions';
export const TRUCK_OPEN_SUBSCRIPTIONS_TABLE = 'truck_open_subscriptions';
export const NEARBY_OPEN_SUBSCRIPTIONS_TABLE = 'nearby_open_subscriptions';
const FOOD_TRUCKS_TABLE = 'food_trucks';

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

interface IdRow {
  id: number;
}

/**
 * 로그에 남길 오류 메시지에서 푸시 주소·키처럼 보이는 값을 가린다.
 * Supabase(PostgREST) 오류 message 는 보통 값을 담지 않지만, 혹시 담더라도 구독 원문이 로그에 남지 않게 한다.
 * - URL 모양(`스킴:` 바로 뒤에 공백이 아닌 값, `https://...`·`https:host`·`mailto:...`)은 `[url]`,
 *   (`code: 23505` 처럼 콜론 뒤에 공백이 오는 일반 문구는 그대로 둔다) 대문자나 숫자가 섞인 20자 이상 base64url 덩어리(키)는 `[redacted]` 로 바꾼다.
 *   소문자·밑줄뿐인 제약·테이블 이름(`push_subscriptions_endpoint_key`)은 남겨 원인을 알 수 있게 한다.
 * - `details`·`hint` 는 값이 들어갈 수 있어 아예 남기지 않는다.
 */
export function redactSubscriptionValues(message: string): string {
  return message
    .replace(/(?<![\w+.-])[a-z][a-z0-9+.-]*:(?![\s:])\S+/gi, '[url]')
    .replace(/(?<![\w-])(?=[\w-]*[A-Z0-9])[\w-]{20,}/g, '[redacted]');
}

/**
 * 웹 푸시 구독 저장소. 손님(인증 없음)의 브라우저 구독과 트럭·주변 오픈 구독을 저장·삭제한다.
 * Supabase 오류 원문은 로그로만 남기고(구독 값은 가림) 500 으로 바꾼다.
 */
@Injectable()
export class NotificationsRepository {
  private readonly logger = new Logger(NotificationsRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /** 푸드트럭이 있는지. id 만 읽는다. */
  async foodTruckExists(foodTruckId: number): Promise<boolean> {
    const { data, error } = await this.client
      .from(FOOD_TRUCKS_TABLE)
      .select('id')
      .eq('id', foodTruckId)
      .maybeSingle();
    if (error) {
      throw this.fail(FOOD_TRUCKS_TABLE, 'foodTruckExists', error);
    }
    return data !== null;
  }

  /**
   * 브라우저 구독을 endpoint 기준으로 넣거나(없으면) 키를 갱신한다(있으면). 구독 id 를 돌려준다.
   * (`on conflict (endpoint) do update`, updated_at 은 트리거가 갱신한다.)
   */
  async upsertPushSubscription(
    subscription: PushSubscriptionInput,
  ): Promise<number> {
    const { data, error } = await this.client
      .from(PUSH_SUBSCRIPTIONS_TABLE)
      .upsert(
        {
          endpoint: subscription.endpoint,
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
        { onConflict: 'endpoint' },
      )
      .select('id')
      .single();
    if (error) {
      throw this.fail(
        PUSH_SUBSCRIPTIONS_TABLE,
        'upsertPushSubscription',
        error,
      );
    }
    return Number((data as unknown as IdRow).id);
  }

  /** endpoint 로 브라우저 구독 id 를 찾는다. 없으면 null. */
  async findPushSubscriptionId(endpoint: string): Promise<number | null> {
    const { data, error } = await this.client
      .from(PUSH_SUBSCRIPTIONS_TABLE)
      .select('id')
      .eq('endpoint', endpoint)
      .maybeSingle();
    if (error) {
      throw this.fail(
        PUSH_SUBSCRIPTIONS_TABLE,
        'findPushSubscriptionId',
        error,
      );
    }
    return data ? Number((data as unknown as IdRow).id) : null;
  }

  /** 이 브라우저가 이 트럭을 이미 구독했는지 */
  async hasTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from(TRUCK_OPEN_SUBSCRIPTIONS_TABLE)
      .select('food_truck_id')
      .eq('push_subscription_id', pushSubscriptionId)
      .eq('food_truck_id', foodTruckId)
      .maybeSingle();
    if (error) {
      throw this.fail(
        TRUCK_OPEN_SUBSCRIPTIONS_TABLE,
        'hasTruckSubscription',
        error,
      );
    }
    return data !== null;
  }

  /** 이 브라우저가 구독한 트럭 수(행을 읽지 않고 개수만 센다) */
  async countTruckSubscriptions(pushSubscriptionId: number): Promise<number> {
    const { count, error } = await this.client
      .from(TRUCK_OPEN_SUBSCRIPTIONS_TABLE)
      .select('food_truck_id', { count: 'exact', head: true })
      .eq('push_subscription_id', pushSubscriptionId);
    if (error) {
      throw this.fail(
        TRUCK_OPEN_SUBSCRIPTIONS_TABLE,
        'countTruckSubscriptions',
        error,
      );
    }
    return count ?? 0;
  }

  /** 트럭 구독을 넣는다. 이미 있으면 아무것도 하지 않는다(`on conflict do nothing`, 멱등). */
  async addTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<void> {
    const { error } = await this.client
      .from(TRUCK_OPEN_SUBSCRIPTIONS_TABLE)
      .upsert(
        {
          push_subscription_id: pushSubscriptionId,
          food_truck_id: foodTruckId,
        },
        {
          onConflict: 'push_subscription_id,food_truck_id',
          ignoreDuplicates: true,
        },
      );
    if (error) {
      throw this.fail(
        TRUCK_OPEN_SUBSCRIPTIONS_TABLE,
        'addTruckSubscription',
        error,
      );
    }
  }

  /** 트럭 구독 하나를 지운다. 없으면 아무것도 하지 않는다. */
  async deleteTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<void> {
    const { error } = await this.client
      .from(TRUCK_OPEN_SUBSCRIPTIONS_TABLE)
      .delete()
      .eq('push_subscription_id', pushSubscriptionId)
      .eq('food_truck_id', foodTruckId);
    if (error) {
      throw this.fail(
        TRUCK_OPEN_SUBSCRIPTIONS_TABLE,
        'deleteTruckSubscription',
        error,
      );
    }
  }

  /** 주변 구독을 넣거나 교체한다(브라우저당 하나, `on conflict (push_subscription_id) do update`). */
  async upsertNearbySubscription(
    pushSubscriptionId: number,
    area: NearbyArea,
  ): Promise<void> {
    const { error } = await this.client
      .from(NEARBY_OPEN_SUBSCRIPTIONS_TABLE)
      .upsert(
        {
          push_subscription_id: pushSubscriptionId,
          latitude: area.latitude,
          longitude: area.longitude,
          radius_m: area.radiusM,
        },
        { onConflict: 'push_subscription_id' },
      );
    if (error) {
      throw this.fail(
        NEARBY_OPEN_SUBSCRIPTIONS_TABLE,
        'upsertNearbySubscription',
        error,
      );
    }
  }

  /** 주변 구독을 지운다. 없으면 아무것도 하지 않는다. */
  async deleteNearbySubscription(pushSubscriptionId: number): Promise<void> {
    const { error } = await this.client
      .from(NEARBY_OPEN_SUBSCRIPTIONS_TABLE)
      .delete()
      .eq('push_subscription_id', pushSubscriptionId);
    if (error) {
      throw this.fail(
        NEARBY_OPEN_SUBSCRIPTIONS_TABLE,
        'deleteNearbySubscription',
        error,
      );
    }
  }

  private fail(
    table: string,
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `${table}.${operation} 실패: code=${error.code ?? '-'} message=${redactSubscriptionValues(String(error.message))}`,
    );
    return new InternalServerErrorException();
  }
}
