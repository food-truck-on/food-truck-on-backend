/** 도메인 푸드트럭. DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface FoodTruck {
  id: number;
  ownerId: number;
  name: string;
  shareSlug: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateFoodTruckInput {
  ownerId: number;
  name: string;
  shareSlug: string;
}

/** 영업 세션 상태 (`store_sessions.status`) */
export type StoreSessionStatus = 'preparing' | 'open' | 'closed';

/** 내 푸드트럭 조회(FOOD-TRUCK-1)에 쓰는 오늘 세션 요약 */
export interface TodaySessionSummary {
  status: StoreSessionStatus;
  /** 위치를 아직 정하지 않았으면 null */
  locationLabel: string | null;
  /** `preparing` 이면 트럭의 판매 중(`is_active`) 메뉴 수, `open`·`closed` 면 세션 메뉴 스냅샷(`session_menus`) 수 */
  menuCount: number;
}
