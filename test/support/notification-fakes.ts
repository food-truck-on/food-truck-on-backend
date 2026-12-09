import type { PushSubscription, RequestOptions } from 'web-push';
import type { BoundingBox } from '../../src/common/geo/distance.js';
import type {
  NearbyArea,
  NearbyTarget,
  PushSubscriptionInput,
  PushTarget,
} from '../../src/notifications/notification.model.js';
import type { PushSender } from '../../src/notifications/push-sender.js';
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

  /** 오픈 알림 대상: 그 트럭을 구독한 브라우저 구독(구독 id 순) */
  findTruckOpenTargets(foodTruckId: number): Promise<PushTarget[]> {
    const targets = [...this.truckSubscriptions]
      .map((key) => key.split(':').map(Number))
      .filter(([, truckId]) => truckId === foodTruckId)
      .map(([subscriptionId]) => subscriptionId)
      .sort((a, b) => a - b)
      .map((subscriptionId) => this.pushSubscriptions.get(subscriptionId))
      .filter((target): target is StoredPushSubscription => !!target)
      .map((target) => ({ ...target }));
    return Promise.resolve(targets);
  }

  /** 주변 구독 중 지점이 `box` 안인 것(구독 id 순). 반경 거리는 호출자가 거른다. */
  findNearbyOpenCandidates(box: BoundingBox): Promise<NearbyTarget[]> {
    const candidates: NearbyTarget[] = [];
    const ids = [...this.nearbySubscriptions.keys()].sort((a, b) => a - b);
    for (const id of ids) {
      const area = this.nearbySubscriptions.get(id) as NearbyArea;
      const target = this.pushSubscriptions.get(id);
      const inLatitude =
        area.latitude >= box.minLatitude && area.latitude <= box.maxLatitude;
      const inLongitude =
        !box.longitude ||
        (area.longitude >= box.longitude.min &&
          area.longitude <= box.longitude.max);
      if (target && inLatitude && inLongitude) {
        candidates.push({
          target: { ...target },
          latitude: area.latitude,
          longitude: area.longitude,
          radiusM: area.radiusM,
        });
      }
    }
    return Promise.resolve(candidates);
  }

  /** 브라우저 구독을 지운다. 트럭·주변 구독도 함께 지운다(FK cascade). */
  deletePushSubscription(id: number): Promise<void> {
    this.pushSubscriptions.delete(id);
    this.nearbySubscriptions.delete(id);
    for (const key of this.truckSubscriptions) {
      if (key.startsWith(`${id}:`)) {
        this.truckSubscriptions.delete(key);
      }
    }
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

export interface SentPush {
  subscription: PushSubscription;
  payload: string;
  options: RequestOptions;
}

/**
 * 가짜 웹 푸시 발송기. 실제 푸시 서비스에 보내지 않고 호출을 기록한다.
 * `respond` 로 endpoint 별 결과(예: `WebPushError` 410 거절)를 정한다. 기본은 성공.
 */
export class FakePushSender implements PushSender {
  readonly sent: SentPush[] = [];
  respond: (endpoint: string) => Promise<unknown> = () =>
    Promise.resolve({ statusCode: 201 });

  send(
    subscription: PushSubscription,
    payload: string,
    options: RequestOptions,
  ): Promise<unknown> {
    this.sent.push({ subscription, payload, options });
    return this.respond(subscription.endpoint);
  }

  clear(): void {
    this.sent.length = 0;
    this.respond = () => Promise.resolve({ statusCode: 201 });
  }
}
