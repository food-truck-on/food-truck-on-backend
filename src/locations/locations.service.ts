import { Injectable, NotFoundException } from '@nestjs/common';
import { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Location } from './location.model.js';
import { LocationsRepository } from './locations.repository.js';

export const LOCATION_NOT_FOUND_MESSAGE = '장소를 찾을 수 없습니다.';

/** 장소 추가 값. 문자열은 앞뒤 공백을 제거한 값(DTO 가 처리). */
export interface NewLocation {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

/** 자주 가는 장소 (LOCATION-1~3, 5). 모든 메서드는 먼저 트럭 소유자를 확인한다(없음 404, 남의 것 403). */
@Injectable()
export class LocationsService {
  constructor(
    private readonly ownership: FoodTruckOwnershipService,
    private readonly locations: LocationsRepository,
  ) {}

  /** LOCATION-1. 등록 순 목록. */
  async list(foodTruckId: number, ownerId: number): Promise<Location[]> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    return this.locations.findByFoodTruck(foodTruckId);
  }

  /** LOCATION-2. 저장된 장소(좌표는 DB 가 소수 7자리로 맞춘 값)를 돌려준다. */
  async add(
    foodTruckId: number,
    ownerId: number,
    input: NewLocation,
  ): Promise<Location> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    return this.locations.create({ foodTruckId, ...input });
  }

  /** LOCATION-3. 그 트럭의 장소가 아니거나 없으면 404. */
  async remove(
    foodTruckId: number,
    ownerId: number,
    locationId: number,
  ): Promise<void> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const deleted = await this.locations.deleteInFoodTruck(
      foodTruckId,
      locationId,
    );
    if (!deleted) {
      throw new NotFoundException(LOCATION_NOT_FOUND_MESSAGE);
    }
  }

  /**
   * LOCATION-5. 고정(별) 여부를 바꾸고 바뀐 장소를 돌려준다. 같은 값으로 다시 보내도 그대로 성공한다(멱등).
   * 그 트럭의 장소가 아니거나 없으면 404.
   */
  async setFavorite(
    foodTruckId: number,
    ownerId: number,
    locationId: number,
    isFavorite: boolean,
  ): Promise<Location> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const updated = await this.locations.setFavorite(
      foodTruckId,
      locationId,
      isFavorite,
    );
    if (!updated) {
      throw new NotFoundException(LOCATION_NOT_FOUND_MESSAGE);
    }
    return updated;
  }
}
