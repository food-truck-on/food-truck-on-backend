import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Location } from './location.model.js';
import type { LocationsRepository } from './locations.repository.js';
import { LocationsService } from './locations.service.js';

const location: Location = {
  id: 1,
  foodTruckId: 3,
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  createdAt: new Date(),
};

const newLocation = {
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
};

function setup(options: { forbidden?: boolean; deleted?: boolean } = {}) {
  const assertOwned = vi.fn(async () => {
    if (options.forbidden) {
      throw new ForbiddenException();
    }
    return {};
  });
  const findByFoodTruck = vi.fn(async () => [location]);
  const create = vi.fn(async () => location);
  const deleteInFoodTruck = vi.fn(async () => options.deleted ?? true);
  const service = new LocationsService(
    { assertOwned } as unknown as FoodTruckOwnershipService,
    {
      findByFoodTruck,
      create,
      deleteInFoodTruck,
    } as unknown as LocationsRepository,
  );
  return { service, assertOwned, findByFoodTruck, create, deleteInFoodTruck };
}

describe('LocationsService', () => {
  it('list 는 소유자를 확인한 뒤 트럭의 장소를 돌려준다', async () => {
    const { service, assertOwned, findByFoodTruck } = setup();

    await expect(service.list(3, 7)).resolves.toEqual([location]);
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(findByFoodTruck).toHaveBeenCalledWith(3);
  });

  it('add 는 소유자를 확인한 뒤 트럭 id 를 붙여 만든다', async () => {
    const { service, assertOwned, create } = setup();

    await expect(service.add(3, 7, newLocation)).resolves.toBe(location);
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(create).toHaveBeenCalledWith({ foodTruckId: 3, ...newLocation });
  });

  it('remove 는 소유자를 확인한 뒤 그 트럭의 장소를 지운다', async () => {
    const { service, assertOwned, deleteInFoodTruck } = setup();

    await expect(service.remove(3, 7, 5)).resolves.toBeUndefined();
    expect(assertOwned).toHaveBeenCalledWith(3, 7);
    expect(deleteInFoodTruck).toHaveBeenCalledWith(3, 5);
  });

  it('remove 는 지운 행이 없으면 404', async () => {
    const { service } = setup({ deleted: false });

    await expect(service.remove(3, 7, 5)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('남의 트럭이면 403 을 전파하고 저장소를 건드리지 않는다', async () => {
    const { service, findByFoodTruck, create, deleteInFoodTruck } = setup({
      forbidden: true,
    });

    await expect(service.list(3, 8)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.add(3, 8, newLocation)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.remove(3, 8, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(findByFoodTruck).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(deleteInFoodTruck).not.toHaveBeenCalled();
  });
});
