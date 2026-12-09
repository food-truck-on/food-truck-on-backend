import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { FOOD_TRUCK_NOT_FOUND_MESSAGE } from '../food-trucks/food-truck-ownership.service.js';
import type {
  NearbyArea,
  PushSubscriptionInput,
} from './notification.model.js';
import { NotificationsRepository } from './notifications.repository.js';

/** 브라우저(구독) 하나가 구독할 수 있는 트럭 수 */
export const TRUCK_SUBSCRIPTION_LIMIT = 100;

export const TRUCK_SUBSCRIPTION_LIMIT_MESSAGE = `오픈 알림은 푸드트럭 ${TRUCK_SUBSCRIPTION_LIMIT}개까지 구독할 수 있습니다.`;

/**
 * 웹 푸시 오픈 알림 구독(NOTIFICATION-1~5). 손님은 로그인하지 않아 브라우저 구독(endpoint)이 손님을 대신한다.
 * 이 서비스는 구독 저장·해지만 한다(오픈 알림 발송은 OpenNotificationService).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly notifications: NotificationsRepository,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** NOTIFICATION-4. 브라우저가 구독할 때 쓰는 서버 VAPID 공개키 */
  getVapidPublicKey(): string {
    return this.config.get('VAPID_PUBLIC_KEY', { infer: true });
  }

  /**
   * NOTIFICATION-1. 트럭 오픈 알림 구독.
   * - 트럭이 없으면 404(아무것도 저장하지 않는다).
   * - 브라우저 구독은 endpoint 기준으로 넣거나 키를 갱신한다.
   * - 이미 구독한 트럭이면 그대로 둔다(멱등, 상한 계산에서도 뺀다).
   * - 새 트럭인데 이미 `TRUCK_SUBSCRIPTION_LIMIT` 개를 구독했으면 409.
   *   개수 확인과 추가가 한 트랜잭션이 아니라, 같은 브라우저의 동시 요청이면 상한을 조금 넘을 수 있다(허용).
   */
  async subscribeTruck(
    foodTruckId: number,
    subscription: PushSubscriptionInput,
  ): Promise<void> {
    if (!(await this.notifications.foodTruckExists(foodTruckId))) {
      throw new NotFoundException(FOOD_TRUCK_NOT_FOUND_MESSAGE);
    }
    const subscriptionId =
      await this.notifications.upsertPushSubscription(subscription);
    if (
      await this.notifications.hasTruckSubscription(subscriptionId, foodTruckId)
    ) {
      return;
    }
    const count =
      await this.notifications.countTruckSubscriptions(subscriptionId);
    if (count >= TRUCK_SUBSCRIPTION_LIMIT) {
      throw new ConflictException(TRUCK_SUBSCRIPTION_LIMIT_MESSAGE);
    }
    await this.notifications.addTruckSubscription(subscriptionId, foodTruckId);
  }

  /**
   * NOTIFICATION-3. 트럭 오픈 알림 해지. 그 트럭 구독만 지운다.
   * 구독이나 트럭이 없어도 성공으로 본다(존재 여부를 알려 주지 않는다).
   * 남은 구독이 없는 브라우저 구독 행은 지우지 않는다(동시에 들어온 구독과 경쟁하지 않게 한다).
   */
  async unsubscribeTruck(foodTruckId: number, endpoint: string): Promise<void> {
    const subscriptionId =
      await this.notifications.findPushSubscriptionId(endpoint);
    if (subscriptionId === null) {
      return;
    }
    await this.notifications.deleteTruckSubscription(
      subscriptionId,
      foodTruckId,
    );
  }

  /** NOTIFICATION-2. 주변 트럭 오픈 알림 구독. 브라우저당 영역 하나라 다시 구독하면 교체한다. */
  async subscribeNearby(
    subscription: PushSubscriptionInput,
    area: NearbyArea,
  ): Promise<void> {
    const subscriptionId =
      await this.notifications.upsertPushSubscription(subscription);
    await this.notifications.upsertNearbySubscription(subscriptionId, area);
  }

  /** NOTIFICATION-5. 주변 트럭 오픈 알림 해지. 없어도 성공으로 본다. */
  async unsubscribeNearby(endpoint: string): Promise<void> {
    const subscriptionId =
      await this.notifications.findPushSubscriptionId(endpoint);
    if (subscriptionId === null) {
      return;
    }
    await this.notifications.deleteNearbySubscription(subscriptionId);
  }
}
