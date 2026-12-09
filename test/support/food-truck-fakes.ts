import type {
  CreateFoodTruckInput,
  FoodTruck,
  TodaySessionSummary,
  UpdateFoodTruckInput,
} from '../../src/food-trucks/food-truck.model.js';
import {
  FoodTruckAlreadyExistsError,
  ShareSlugTakenError,
} from '../../src/food-trucks/food-trucks.repository.js';
import type { InMemoryMenusRepository } from './menu-fakes.js';
import type { InMemorySessionsRepository } from './session-fakes.js';

/**
 * 실제 Supabase 대신 쓰는 메모리 푸드트럭 저장소. owner_id·share_slug unique 를 흉내 낸다.
 * 영업 세션 요약은 `addSession` 으로 (트럭, 날짜) 마다 심어 두거나(`menuCount` = 스냅샷 수),
 * `linkSessions` 로 세션 가짜 저장소를 이어 거기서 읽는다.
 * `linkMenus` 로 메뉴 가짜 저장소를 이으면 실제 저장소처럼 `preparing` 세션의 메뉴 수를 판매 중 메뉴 수로 센다.
 */
export class InMemoryFoodTrucksRepository {
  readonly foodTrucks = new Map<number, FoodTruck>();
  /** key: `${foodTruckId}:${YYYY-MM-DD}` (store_sessions 의 (food_truck_id, session_date) unique) */
  readonly sessions = new Map<string, TodaySessionSummary>();
  private nextId = 1;
  private linkedMenus: InMemoryMenusRepository | null = null;
  private linkedSessions: InMemorySessionsRepository | null = null;

  linkMenus(menus: InMemoryMenusRepository): void {
    this.linkedMenus = menus;
  }

  linkSessions(sessions: InMemorySessionsRepository): void {
    this.linkedSessions = sessions;
  }

  addSession(
    foodTruckId: number,
    date: string,
    session: TodaySessionSummary,
  ): void {
    this.sessions.set(`${foodTruckId}:${date}`, session);
  }

  findTodaySession(
    foodTruckId: number,
    date: string,
  ): Promise<TodaySessionSummary | null> {
    const summary =
      this.sessions.get(`${foodTruckId}:${date}`) ??
      this.linkedSummary(foodTruckId, date);
    if (!summary || summary.status !== 'preparing' || !this.linkedMenus) {
      return Promise.resolve(summary ? { ...summary } : null);
    }
    const activeCount = [...this.linkedMenus.menus.values()].filter(
      (menu) => menu.foodTruckId === foodTruckId && menu.isActive,
    ).length;
    return Promise.resolve({ ...summary, menuCount: activeCount });
  }

  private linkedSummary(
    foodTruckId: number,
    date: string,
  ): TodaySessionSummary | null {
    const session = this.linkedSessions?.find(foodTruckId, date);
    if (!session || !this.linkedSessions) {
      return null;
    }
    return {
      status: session.status,
      locationLabel: session.locationLabel,
      menuCount: this.linkedSessions.snapshotsOf(session.id).length,
    };
  }

  findById(id: number): Promise<FoodTruck | null> {
    return Promise.resolve(this.foodTrucks.get(id) ?? null);
  }

  findByOwnerId(ownerId: number): Promise<FoodTruck | null> {
    for (const foodTruck of this.foodTrucks.values()) {
      if (foodTruck.ownerId === ownerId) {
        return Promise.resolve(foodTruck);
      }
    }
    return Promise.resolve(null);
  }

  create(input: CreateFoodTruckInput): Promise<FoodTruck> {
    for (const foodTruck of this.foodTrucks.values()) {
      if (foodTruck.ownerId === input.ownerId) {
        return Promise.reject(new FoodTruckAlreadyExistsError());
      }
      if (foodTruck.shareSlug === input.shareSlug) {
        return Promise.reject(new ShareSlugTakenError());
      }
    }
    const foodTruck: FoodTruck = {
      id: this.nextId,
      ...input,
      description: input.description ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.foodTrucks.set(foodTruck.id, foodTruck);
    this.nextId += 1;
    return Promise.resolve(foodTruck);
  }

  /** 실제 저장소처럼 이름·소개글만 바꾸고(share_slug·owner 는 그대로) updatedAt 을 갱신한다. 없으면 null. */
  update(id: number, input: UpdateFoodTruckInput): Promise<FoodTruck | null> {
    const existing = this.foodTrucks.get(id);
    if (!existing) {
      return Promise.resolve(null);
    }
    const updated: FoodTruck = {
      ...existing,
      name: input.name,
      description: input.description,
      updatedAt: new Date(),
    };
    this.foodTrucks.set(id, updated);
    return Promise.resolve(updated);
  }

  clear(): void {
    this.foodTrucks.clear();
    this.sessions.clear();
  }
}
