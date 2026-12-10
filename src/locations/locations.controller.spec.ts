import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from '../users/user.model.js';
import type { Location } from './location.model.js';
import { LocationsController } from './locations.controller.js';
import type { LocationsService } from './locations.service.js';

const user: User = {
  id: 7,
  provider: 'kakao',
  providerId: 'kakao-7',
  nickname: '사장님',
  refreshTokenHash: null,
  refreshTokenExpiresAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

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

const response = {
  id: 1,
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
  is_favorite: false,
};

function handler(name: keyof LocationsController): object {
  return Object.getOwnPropertyDescriptor(LocationsController.prototype, name)
    ?.value as object;
}

describe('LocationsController', () => {
  it('list 는 현재 사용자로 조회하고 명세의 키만 답한다', async () => {
    const list = vi.fn(async () => [location]);
    const controller = new LocationsController({
      list,
    } as unknown as LocationsService);

    const result = await controller.list(user, 3);

    expect(result).toEqual([response]);
    expect(Object.keys(result[0]).sort()).toEqual([
      'address',
      'id',
      'is_favorite',
      'latitude',
      'longitude',
      'name',
    ]);
    expect(list).toHaveBeenCalledWith(3, 7);
  });

  it('add 는 본문 값으로 추가하고 만든 장소를 답한다', async () => {
    const add = vi.fn(async () => location);
    const controller = new LocationsController({
      add,
    } as unknown as LocationsService);

    await expect(
      controller.add(user, 3, {
        name: '행복아파트 정문',
        address: '행복아파트 정문 앞',
        latitude: 37.1234567,
        longitude: 127.1234567,
      }),
    ).resolves.toEqual(response);
    expect(add).toHaveBeenCalledWith(3, 7, {
      name: '행복아파트 정문',
      address: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
    });
  });

  it('remove 는 트럭·사용자·장소 id 로 지운다', async () => {
    const remove = vi.fn(async () => undefined);
    const controller = new LocationsController({
      remove,
    } as unknown as LocationsService);

    await expect(controller.remove(user, 3, 5)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith(3, 7, 5);
  });

  it('setFavorite 는 트럭·장소·사용자 id 와 본문 값으로 바꾸고 바뀐 장소 전체를 답한다', async () => {
    const setFavorite = vi.fn(async () => ({ ...location, isFavorite: true }));
    const controller = new LocationsController({
      setFavorite,
    } as unknown as LocationsService);

    await expect(
      controller.setFavorite(user, 3, 5, { is_favorite: true }),
    ).resolves.toEqual({ ...response, is_favorite: true });
    expect(setFavorite).toHaveBeenCalledWith(3, 7, 5, true);
  });

  it('컨트롤러 전체에 JwtAuthGuard 를 쓰고 경로는 food-trucks/:foodTruckId/locations', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, LocationsController)).toEqual([
      JwtAuthGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, LocationsController)).toBe(
      'food-trucks/:foodTruckId/locations',
    );
  });

  it.each<[keyof LocationsController, RequestMethod, string, HttpStatus]>([
    ['list', RequestMethod.GET, '/', HttpStatus.OK],
    ['add', RequestMethod.POST, '/', HttpStatus.CREATED],
    ['remove', RequestMethod.DELETE, ':locationId', HttpStatus.NO_CONTENT],
    ['setFavorite', RequestMethod.PATCH, ':locationId/favorite', HttpStatus.OK],
  ])(
    '%s 는 메서드·경로·상태 코드가 명세와 같다',
    (name, method, path, code) => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler(name))).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler(name))).toBe(path);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler(name))).toBe(code);
    },
  );
});
