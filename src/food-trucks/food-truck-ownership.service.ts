import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FoodTruck } from './food-truck.model.js';
import { FoodTrucksRepository } from './food-trucks.repository.js';

export const FOOD_TRUCK_NOT_FOUND_MESSAGE = '푸드트럭을 찾을 수 없습니다.';
export const FOOD_TRUCK_FORBIDDEN_MESSAGE = '내 푸드트럭이 아닙니다.';

/**
 * `/food-trucks/:foodTruckId/...` 경로의 소유자 확인.
 * 장소·메뉴·세션 API 가 같은 규칙을 쓰도록 한 곳에 둔다.
 */
@Injectable()
export class FoodTruckOwnershipService {
  constructor(private readonly foodTrucks: FoodTrucksRepository) {}

  /**
   * 트럭이 `ownerId` 사장님의 것인지 확인하고 트럭을 돌려준다.
   * - 트럭이 없으면 404.
   * - 있지만 다른 사장님의 트럭이면 403.
   */
  async assertOwned(foodTruckId: number, ownerId: number): Promise<FoodTruck> {
    const foodTruck = await this.foodTrucks.findById(foodTruckId);
    if (!foodTruck) {
      throw new NotFoundException(FOOD_TRUCK_NOT_FOUND_MESSAGE);
    }
    if (foodTruck.ownerId !== ownerId) {
      throw new ForbiddenException(FOOD_TRUCK_FORBIDDEN_MESSAGE);
    }
    return foodTruck;
  }
}
