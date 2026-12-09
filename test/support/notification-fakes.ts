import type {
  NearbyArea,
  PushSubscriptionInput,
} from '../../src/notifications/notification.model.js';
import type { InMemoryFoodTrucksRepository } from './food-truck-fakes.js';

export interface StoredPushSubscription extends PushSubscriptionInput {
  id: number;
}

/**
 * 실제 Supabase 대신 쓰는 메모리 알림 구독 저장소. 실제 테이블의 의미를 흉내 낸다:
 * push_subscriptions(endpoint unique, upsert 면 키 갱신), truck_open_subscriptions((구독, 트럭) 기본 키, 중복 무시),
 * nearby_open_subscriptions(구독당 하나, upsert 면 교체). 트럭 존재 확인은 푸드트럭 가짜 저장소를 읽는다.
 */
export class InMemoryNotificationsRepository {
  readonly pushSubscriptions = new Map<number, StoredPushSubscription>();
  /** key: `${pushSubscriptionId}:${foodTruckId}` */
  readonly truckSubscriptions = new Set<string>();
  /** key: pushSubscriptionId */
  readonly nearbySubscriptions = new Map<number, NearbyArea>();
  /** 설정하면 `upsertPushSubscription` 이 이 오류로 거절한다(한 번). */
  upsertPushSubscriptionError: Error | null = null;
  private nextId = 1;

  constructor(private readonly foodTrucks: InMemoryFoodTrucksRepository) {}

  foodTruckExists(foodTruckId: number): Promise<boolean> {
    return Promise.resolve(this.foodTrucks.foodTrucks.has(foodTruckId));
  }

  upsertPushSubscription(subscription: PushSubscriptionInput): Promise<number> {
    const failure = this.upsertPushSubscriptionError;
    this.upsertPushSubscriptionError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    const existing = this.byEndpoint(subscription.endpoint);
    const id = existing?.id ?? this.nextId++;
    this.pushSubscriptions.set(id, { id, ...subscription });
    return Promise.resolve(id);
  }

  findPushSubscriptionId(endpoint: string): Promise<number | null> {
    return Promise.resolve(this.byEndpoint(endpoint)?.id ?? null);
  }

  hasTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<boolean> {
    return Promise.resolve(
      this.truckSubscriptions.has(`${pushSubscriptionId}:${foodTruckId}`),
    );
  }

  countTruckSubscriptions(pushSubscriptionId: number): Promise<number> {
    return Promise.resolve(this.truckIdsOf(pushSubscriptionId).length);
  }

  addTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<void> {
    this.truckSubscriptions.add(`${pushSubscriptionId}:${foodTruckId}`);
    return Promise.resolve();
  }

  deleteTruckSubscription(
    pushSubscriptionId: number,
    foodTruckId: number,
  ): Promise<void> {
    this.truckSubscriptions.delete(`${pushSubscriptionId}:${foodTruckId}`);
    return Promise.resolve();
  }

  upsertNearbySubscription(
    pushSubscriptionId: number,
    area: NearbyArea,
  ): Promise<void> {
    this.nearbySubscriptions.set(pushSubscriptionId, { ...area });
    return Promise.resolve();
  }

  deleteNearbySubscription(pushSubscriptionId: number): Promise<void> {
    this.nearbySubscriptions.delete(pushSubscriptionId);
    return Promise.resolve();
  }

  /** endpoint 의 구독이 구독 중인 트럭 id(오름차순) */
  trucksOf(endpoint: string): number[] {
    const subscription = this.byEndpoint(endpoint);
    return subscription ? this.truckIdsOf(subscription.id) : [];
  }

  /** endpoint 의 주변 구독. 없으면 undefined */
  nearbyOf(endpoint: string): NearbyArea | undefined {
    const subscription = this.byEndpoint(endpoint);
    return subscription
      ? this.nearbySubscriptions.get(subscription.id)
      : undefined;
  }

  byEndpoint(endpoint: string): StoredPushSubscription | undefined {
    for (const subscription of this.pushSubscriptions.values()) {
      if (subscription.endpoint === endpoint) {
        return subscription;
      }
    }
    return undefined;
  }

  clear(): void {
    this.pushSubscriptions.clear();
    this.truckSubscriptions.clear();
    this.nearbySubscriptions.clear();
    this.upsertPushSubscriptionError = null;
  }

  private truckIdsOf(pushSubscriptionId: number): number[] {
    const prefix = `${pushSubscriptionId}:`;
    return [...this.truckSubscriptions]
      .filter((key) => key.startsWith(prefix))
      .map((key) => Number(key.slice(prefix.length)))
      .sort((a, b) => a - b);
  }
}
