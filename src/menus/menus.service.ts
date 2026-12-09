import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { todayKst } from '../common/time/kst.js';
import { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Menu } from './menu.model.js';
import { MenusRepository } from './menus.repository.js';

export const MENU_NOT_FOUND_MESSAGE = '메뉴를 찾을 수 없습니다.';
export const MENU_SOLD_OUT_CONFLICT_MESSAGE =
  '메뉴 상태가 동시에 바뀌었습니다. 다시 시도해 주세요.';

/** 응답에 쓰는 메뉴. `isSoldOut` 은 저장하지 않고 `sold_out_date == 오늘(KST)` 로 계산한다. */
export interface MenuView {
  id: number;
  name: string;
  price: number;
  isSoldOut: boolean;
  isActive: boolean;
}

/** 품절 토글(MENU-6) 응답. `soldOutDate` 는 품절이면 오늘(KST), 아니면 null. */
export interface MenuSoldOutView {
  id: number;
  name: string;
  isSoldOut: boolean;
  soldOutDate: string | null;
}

/** 메뉴 추가 값. `name` 은 앞뒤 공백을 제거한 값(DTO 가 처리). */
export interface NewMenu {
  name: string;
  price: number;
}

/** 메뉴 수정 값. `isActive` 가 없으면 그대로 둔다. */
export interface MenuUpdate {
  name: string;
  price: number;
  isSoldOut: boolean;
  isActive?: boolean;
}

/** 오늘(KST) 품절로 바꾼 메뉴만 품절이다. 날이 바뀌면 저절로 풀린다. */
export function isSoldOutToday(
  menu: Pick<Menu, 'soldOutDate'>,
  now: Date,
): boolean {
  return menu.soldOutDate === todayKst(now);
}

export function toMenuView(menu: Menu, now: Date): MenuView {
  return {
    id: menu.id,
    name: menu.name,
    price: menu.price,
    isSoldOut: isSoldOutToday(menu, now),
    isActive: menu.isActive,
  };
}

/**
 * 메뉴 (MENU-1~4·6). 모든 메서드는 먼저 트럭 소유자를 확인한다(없음 404, 남의 것 403).
 * `now` 는 오늘 날짜(KST) 계산에 쓰는 현재 시각이다(테스트에서 고정한다).
 */
@Injectable()
export class MenusService {
  constructor(
    private readonly ownership: FoodTruckOwnershipService,
    private readonly menus: MenusRepository,
  ) {}

  /** MENU-1. 비활성 메뉴 포함, 등록 순 목록. */
  async list(
    foodTruckId: number,
    ownerId: number,
    now: Date = new Date(),
  ): Promise<MenuView[]> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const menus = await this.menus.findByFoodTruck(foodTruckId);
    return menus.map((menu) => toMenuView(menu, now));
  }

  /** MENU-2. 새 메뉴는 품절 아님·판매 중이다. */
  async add(
    foodTruckId: number,
    ownerId: number,
    input: NewMenu,
    now: Date = new Date(),
  ): Promise<MenuView> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const menu = await this.menus.create({ foodTruckId, ...input });
    return toMenuView(menu, now);
  }

  /**
   * MENU-3. `isSoldOut` true 면 `sold_out_date = 오늘(KST)`, false 면 null.
   * 그 트럭의 메뉴가 아니거나 없으면 404.
   */
  async update(
    foodTruckId: number,
    ownerId: number,
    menuId: number,
    input: MenuUpdate,
    now: Date = new Date(),
  ): Promise<MenuView> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const updated = await this.menus.updateInFoodTruck(foodTruckId, menuId, {
      name: input.name,
      price: input.price,
      soldOutDate: input.isSoldOut ? todayKst(now) : null,
      isActive: input.isActive,
    });
    if (!updated) {
      throw new NotFoundException(MENU_NOT_FOUND_MESSAGE);
    }
    return toMenuView(updated, now);
  }

  /**
   * MENU-6. 오늘(KST) 품절이면 해제(null), 아니면(품절 아님·지난 날 품절) 오늘 품절로 바꾼다.
   * 그 트럭의 메뉴가 아니거나 없으면 404. 읽은 뒤 다른 요청이 먼저 값을 바꿨으면(0행) 409.
   */
  async toggleSoldOut(
    foodTruckId: number,
    ownerId: number,
    menuId: number,
    now: Date = new Date(),
  ): Promise<MenuSoldOutView> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const menu = await this.menus.findInFoodTruck(foodTruckId, menuId);
    if (!menu) {
      throw new NotFoundException(MENU_NOT_FOUND_MESSAGE);
    }
    const next = isSoldOutToday(menu, now) ? null : todayKst(now);
    const updated = await this.menus.toggleSoldOut(
      foodTruckId,
      menuId,
      menu.soldOutDate,
      next,
    );
    if (!updated) {
      throw new ConflictException(MENU_SOLD_OUT_CONFLICT_MESSAGE);
    }
    return {
      id: updated.id,
      name: updated.name,
      isSoldOut: isSoldOutToday(updated, now),
      soldOutDate: updated.soldOutDate,
    };
  }

  /** MENU-4. 진짜 삭제. 그 트럭의 메뉴가 아니거나 없으면 404. */
  async remove(
    foodTruckId: number,
    ownerId: number,
    menuId: number,
  ): Promise<void> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const deleted = await this.menus.deleteInFoodTruck(foodTruckId, menuId);
    if (!deleted) {
      throw new NotFoundException(MENU_NOT_FOUND_MESSAGE);
    }
  }
}
