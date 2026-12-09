import type { StoreSessionStatus } from '../food-trucks/food-truck.model.js';

/** 손님 목록에 나올 수 있는 세션 상태(CUSTOMER-1). `closed` 는 제외한다. */
export type NearbySessionStatus = Exclude<StoreSessionStatus, 'closed'>;

export const NEARBY_SESSION_STATUSES: readonly NearbySessionStatus[] = [
  'preparing',
  'open',
];

/** 오늘 세션에 임베드한 푸드트럭 요약(`food_trucks(id, share_slug, name)`) */
export interface NearbyFoodTruckRef {
  id: number;
  shareSlug: string;
  name: string;
}

/**
 * 주변 목록 후보 한 줄: 오늘(KST) `preparing`·`open` 이고 좌표가 있는 세션 + 그 트럭.
 * `foodTruck` 은 임베드가 비어 오면(정상이라면 FK 로 생기지 않음) null.
 */
export interface NearbySessionCandidate {
  foodTruckId: number;
  status: NearbySessionStatus;
  locationLabel: string | null;
  latitude: number;
  longitude: number;
  /** DB `time` 원문(`HH:mm:ss`). 정하지 않았으면 null */
  openTime: string | null;
  closeTime: string | null;
  foodTruck: NearbyFoodTruckRef | null;
}
