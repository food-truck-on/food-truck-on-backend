import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { FoodTruck } from './food-truck.model.js';
import {
  FOOD_TRUCK_FORBIDDEN_MESSAGE,
  FoodTruckOwnershipService,
} from './food-truck-ownership.service.js';
import type { FoodTrucksRepository } from './food-trucks.repository.js';

const truck: FoodTruck = {
  id: 3,
  ownerId: 7,
  name: '타코야끼 달인',
  description: null,
  shareSlug: 'a1b2c3d4e5',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setup(found: FoodTruck | null) {
  const findById = vi.fn(async () => found);
  const service = new FoodTruckOwnershipService({
    findById,
  } as unknown as FoodTrucksRepository);
  return { service, findById };
}

describe('FoodTruckOwnershipService.assertOwned', () => {
  it('내 트럭이면 트럭을 돌려준다', async () => {
    const { service, findById } = setup(truck);

    await expect(service.assertOwned(3, 7)).resolves.toBe(truck);
    expect(findById).toHaveBeenCalledWith(3);
  });

  it('트럭이 없으면 404', async () => {
    const { service } = setup(null);

    await expect(service.assertOwned(3, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('다른 사장님의 트럭이면 고정 메시지의 403', async () => {
    const { service } = setup(truck);

    const error = await service.assertOwned(3, 8).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(
      FOOD_TRUCK_FORBIDDEN_MESSAGE,
    );
  });

  it('저장소 오류는 그대로 전파한다', async () => {
    const service = new FoodTruckOwnershipService({
      findById: async () => {
        throw new Error('db down');
      },
    } as unknown as FoodTrucksRepository);

    await expect(service.assertOwned(3, 7)).rejects.toThrow('db down');
  });
});
