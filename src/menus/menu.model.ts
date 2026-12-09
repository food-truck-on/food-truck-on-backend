/** 도메인 메뉴. DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface Menu {
  id: number;
  foodTruckId: number;
  name: string;
  price: number;
  /** 품절로 바꾼 날(KST, `YYYY-MM-DD`). 품절이 아니면 null */
  soldOutDate: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateMenuInput {
  foodTruckId: number;
  name: string;
  price: number;
}

/**
 * 메뉴 수정 값(MENU-3). `isActive` 가 없으면(undefined) DB 값을 그대로 둔다.
 */
export interface MenuPatch {
  name: string;
  price: number;
  soldOutDate: string | null;
  isActive?: boolean;
}
