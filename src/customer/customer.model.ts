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

/** 공유 링크 상세(CUSTOMER-2)의 트럭. 사장님 정보(owner_id)는 읽지 않는다. */
export interface CustomerFoodTruck {
  id: number;
  name: string;
  /** 소개글. 없으면 null */
  description: string | null;
}

/** 트럭의 오늘(KST) 세션 중 손님 화면에 필요한 값 */
export interface CustomerTodaySession {
  id: number;
  status: StoreSessionStatus;
  locationLabel: string | null;
  /** 위치를 정하지 않았으면 null */
  latitude: number | null;
  longitude: number | null;
  /** DB `time` 원문(`HH:mm:ss`). 정하지 않았으면 null */
  openTime: string | null;
  closeTime: string | null;
}

/** 트럭의 판매 중 메뉴(손님 화면용 컬럼만) */
export interface CustomerMenu {
  id: number;
  name: string;
  price: number;
  /** 품절로 바꾼 날(KST, `YYYY-MM-DD`). 품절이 아니면 null */
  soldOutDate: string | null;
}

/** 세션 메뉴 스냅샷(손님 화면용 컬럼만) */
export interface CustomerSessionMenu {
  id: number;
  /** 원본 메뉴가 지워졌으면 null */
  menuId: number | null;
  name: string;
  price: number;
}

/** 스냅샷의 품절 판정에 쓰는 원본 메뉴의 품절 날짜 */
export interface MenuSoldOutDate {
  id: number;
  soldOutDate: string | null;
}
