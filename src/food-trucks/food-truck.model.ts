/** 도메인 푸드트럭. DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface FoodTruck {
  id: number;
  ownerId: number;
  name: string;
  /** 소개글. 없으면 null */
  description: string | null;
  shareSlug: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateFoodTruckInput {
  ownerId: number;
  name: string;
  /** 소개글. 생략하거나 null 이면 소개글 없음 */
  description?: string | null;
  shareSlug: string;
}

/** 이름·소개글 수정(FOOD-TRUCK-3). share_slug·소유자는 바꾸지 않는다. */
export interface UpdateFoodTruckInput {
  name: string;
  /** 소개글. null 이면 지운다 */
  description: string | null;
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
