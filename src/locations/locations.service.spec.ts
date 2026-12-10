import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import type { Location } from './location.model.js';
import type { LocationsRepository } from './locations.repository.js';
import {
  LOCATION_NOT_FOUND_MESSAGE,
  LocationsService,
} from './locations.service.js';

const location: Location = {
  id: 1,
  foodTruckId: 3,
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  isFavorite: false,
  createdAt: new Date(),
};

const newLocation = {
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
};

function setup(
  options: { forbidden?: boolean; deleted?: boolean; missing?: boolean } = {},
) {
  const assertOwned = vi.fn(async () => {
    if (options.forbidden) {
      throw new ForbiddenException();
    }
    return {};
  });
  const findByFoodTruck = vi.fn(async () => [location]);
  const create = vi.fn(async () => location);
  const deleteInFoodTruck = vi.fn(async () => options.deleted ?? true);
  const setFavorite = vi.fn(
    async (_foodTruckId: number, _locationId: number, isFavorite: boolean) =>
      options.missing ? null : { ...location, isFavorite },
  );
  const service = new LocationsService(
    { assertOwned } as unknown as FoodTruckOwnershipService,
    {
      findByFoodTruck,
      create,
      deleteInFoodTruck,
      setFavorite,
    } as unknown as LocationsRepository,
  );
  return {
    service,
    assertOwned,
    findByFoodTruck,
    create,
    deleteInFoodTruck,
    setFavorite,
  };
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

  it.each([true, false])(
    'setFavorite 는 소유자를 확인한 뒤 그 트럭의 장소를 is_favorite=%s 로 바꾸고 돌려준다',
    async (isFavorite) => {
      const { service, assertOwned, setFavorite } = setup();

      await expect(service.setFavorite(3, 7, 5, isFavorite)).resolves.toEqual({
        ...location,
        isFavorite,
      });
      expect(assertOwned).toHaveBeenCalledWith(3, 7);
      expect(setFavorite).toHaveBeenCalledWith(3, 5, isFavorite);
    },
  );

  it('setFavorite 는 바뀐 행이 없으면(없거나 다른 트럭의 장소) remove 와 같은 404', async () => {
    const { service } = setup({ missing: true });

    const error = await service
      .setFavorite(3, 7, 5, true)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      LOCATION_NOT_FOUND_MESSAGE,
    );
  });

  it('트럭이 없으면(404) setFavorite 는 저장소를 건드리지 않는다', async () => {
    const { service, assertOwned, setFavorite } = setup();
    assertOwned.mockRejectedValueOnce(new NotFoundException());

    await expect(service.setFavorite(3, 7, 5, true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(setFavorite).not.toHaveBeenCalled();
  });

  it('남의 트럭이면 403 을 전파하고 저장소를 건드리지 않는다', async () => {
    const { service, findByFoodTruck, create, deleteInFoodTruck, setFavorite } =
      setup({
        forbidden: true,
      });

    await expect(service.list(3, 8)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.add(3, 8, newLocation)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.remove(3, 8, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.setFavorite(3, 8, 5, true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(setFavorite).not.toHaveBeenCalled();
    expect(findByFoodTruck).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(deleteInFoodTruck).not.toHaveBeenCalled();
  });
});
