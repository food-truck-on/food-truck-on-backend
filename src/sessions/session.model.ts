import type { StoreSessionStatus } from '../food-trucks/food-truck.model.js';

export type { StoreSessionStatus };

/** 도메인 영업 세션(`store_sessions`). DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface StoreSession {
  id: number;
  foodTruckId: number;
  /** 영업 날짜(KST, `YYYY-MM-DD`) */
  sessionDate: string;
  status: StoreSessionStatus;
  locationId: number | null;
  /** 위치를 아직 정하지 않았으면 null */
  locationLabel: string | null;
  latitude: number | null;
  longitude: number | null;
  /** DB `time` 원문(`HH:mm:ss`). 정하지 않았으면 null */
  openTime: string | null;
  closeTime: string | null;
  openedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateStoreSessionInput {
  foodTruckId: number;
  sessionDate: string;
}

/**
 * 세션 위치 설정 값(LOCATION-4).
 * `openTime`·`closeTime` 은 `HH:mm` 또는 null(비움). undefined 면 기존 값을 바꾸지 않는다.
 */
export interface SessionLocationPatch {
  locationId: number | null;
  locationLabel: string;
  latitude: number;
  longitude: number;
  openTime?: string | null;
  closeTime?: string | null;
}

/** 세션 메뉴 스냅샷(`session_menus`). 오픈 때 판매 중 메뉴의 이름·가격을 저장한다. */
export interface SessionMenu {
  id: number;
  sessionId: number;
  /** 원본 메뉴가 지워졌으면 null */
  menuId: number | null;
  name: string;
  price: number;
  createdAt: Date;
}

/** 오픈 때 `session_menus` 에 저장할 메뉴 한 줄(판매 중 메뉴의 이름·가격 복사본) */
export interface SessionMenuSnapshotInput {
  menuId: number;
  name: string;
  price: number;
}
