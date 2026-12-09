import type {
  CreateFoodTruckInput,
  FoodTruck,
  TodaySessionSummary,
} from '../../src/food-trucks/food-truck.model.js';
import {
  FoodTruckAlreadyExistsError,
  ShareSlugTakenError,
} from '../../src/food-trucks/food-trucks.repository.js';

/**
 * 실제 Supabase 대신 쓰는 메모리 푸드트럭 저장소. owner_id·share_slug unique 를 흉내 낸다.
 * 영업 세션 요약은 `addSession` 으로 (트럭, 날짜) 마다 심어 둔다.
 */
export class InMemoryFoodTrucksRepository {
  readonly foodTrucks = new Map<number, FoodTruck>();
  /** key: `${foodTruckId}:${YYYY-MM-DD}` (store_sessions 의 (food_truck_id, session_date) unique) */
  readonly sessions = new Map<string, TodaySessionSummary>();
  private nextId = 1;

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
    return Promise.resolve(this.sessions.get(`${foodTruckId}:${date}`) ?? null);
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.foodTrucks.set(foodTruck.id, foodTruck);
    this.nextId += 1;
    return Promise.resolve(foodTruck);
  }

  clear(): void {
    this.foodTrucks.clear();
    this.sessions.clear();
  }
}
