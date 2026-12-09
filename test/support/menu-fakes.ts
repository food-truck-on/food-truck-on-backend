import type {
  CreateMenuInput,
  Menu,
  MenuPatch,
} from '../../src/menus/menu.model.js';
import type { InMemorySessionsRepository } from './session-fakes.js';

/** 실제 Supabase 대신 쓰는 메모리 메뉴 저장소. id 는 DB identity 처럼 다시 쓰지 않는다. */
export class InMemoryMenusRepository {
  readonly menus = new Map<number, Menu>();
  private linkedSessions: InMemorySessionsRepository | null = null;
  private nextId = 1;

  /**
   * 세션 가짜 저장소를 이으면 메뉴 삭제 때 `session_menus.menu_id` FK(on delete set null)를 흉내 낸다.
   */
  linkSessions(sessions: InMemorySessionsRepository): void {
    this.linkedSessions = sessions;
  }

  findByFoodTruck(foodTruckId: number): Promise<Menu[]> {
    return Promise.resolve(
      [...this.menus.values()]
        .filter((menu) => menu.foodTruckId === foodTruckId)
        .sort((a, b) => a.id - b.id)
        .map((menu) => ({ ...menu })),
    );
  }

  findActiveByFoodTruck(foodTruckId: number): Promise<Menu[]> {
    return Promise.resolve(
      [...this.menus.values()]
        .filter((menu) => menu.foodTruckId === foodTruckId && menu.isActive)
        .sort((a, b) => a.id - b.id)
        .map((menu) => ({ ...menu })),
    );
  }

  create(input: CreateMenuInput): Promise<Menu> {
    const now = new Date();
    const menu: Menu = {
      id: this.nextId,
      ...input,
      soldOutDate: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.menus.set(menu.id, menu);
    this.nextId += 1;
    return Promise.resolve({ ...menu });
  }

  updateInFoodTruck(
    foodTruckId: number,
    menuId: number,
    patch: MenuPatch,
  ): Promise<Menu | null> {
    const menu = this.menus.get(menuId);
    if (!menu || menu.foodTruckId !== foodTruckId) {
      return Promise.resolve(null);
    }
    const updated: Menu = {
      ...menu,
      name: patch.name,
      price: patch.price,
      soldOutDate: patch.soldOutDate,
      isActive: patch.isActive ?? menu.isActive,
      updatedAt: new Date(),
    };
    this.menus.set(menuId, updated);
    return Promise.resolve({ ...updated });
  }

  /** 실제 저장소처럼 그 트럭의 메뉴만 `isActive = true` 로 바꾸고 바뀐 메뉴를 id 순으로 돌려준다. */
  activateInFoodTruck(foodTruckId: number, menuIds: number[]): Promise<Menu[]> {
    const updated: Menu[] = [];
    for (const menuId of menuIds) {
      const menu = this.menus.get(menuId);
      if (!menu || menu.foodTruckId !== foodTruckId) {
        continue;
      }
      const next: Menu = { ...menu, isActive: true, updatedAt: new Date() };
      this.menus.set(menuId, next);
      updated.push({ ...next });
    }
    return Promise.resolve(updated.sort((a, b) => a.id - b.id));
  }

  findInFoodTruck(foodTruckId: number, menuId: number): Promise<Menu | null> {
    const menu = this.menus.get(menuId);
    if (!menu || menu.foodTruckId !== foodTruckId) {
      return Promise.resolve(null);
    }
    return Promise.resolve({ ...menu });
  }

  /** 실제 저장소처럼 `soldOutDate` 가 아직 `expected` 일 때만 바꾼다(아니면 null = 0행). */
  toggleSoldOut(
    foodTruckId: number,
    menuId: number,
    expected: string | null,
    next: string | null,
  ): Promise<Menu | null> {
    const menu = this.menus.get(menuId);
    if (
      !menu ||
      menu.foodTruckId !== foodTruckId ||
      menu.soldOutDate !== expected
    ) {
      return Promise.resolve(null);
    }
    const updated: Menu = { ...menu, soldOutDate: next, updatedAt: new Date() };
    this.menus.set(menuId, updated);
    return Promise.resolve({ ...updated });
  }

  deleteInFoodTruck(foodTruckId: number, menuId: number): Promise<boolean> {
    const menu = this.menus.get(menuId);
    if (!menu || menu.foodTruckId !== foodTruckId) {
      return Promise.resolve(false);
    }
    this.menus.delete(menuId);
    // session_menus.menu_id 는 on delete set null
    for (const snapshot of this.linkedSessions?.sessionMenus.values() ?? []) {
      if (snapshot.menuId === menuId) {
        snapshot.menuId = null;
      }
    }
    return Promise.resolve(true);
  }

  /** 시드처럼 저장된 값을 직접 바꾼다(예: 어제 품절). */
  set(menuId: number, values: Partial<Menu>): void {
    const menu = this.menus.get(menuId);
    if (!menu) {
      throw new Error(`menu ${menuId} not found`);
    }
    this.menus.set(menuId, { ...menu, ...values });
  }

  clear(): void {
    this.menus.clear();
  }
}
