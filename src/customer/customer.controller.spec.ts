import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { CustomerController } from './customer.controller.js';
import type {
  CustomerService,
  FoodTruckDetailView,
  NearbyFoodTrucksView,
} from './customer.service.js';

function handler(name: keyof CustomerController): object {
  return Object.getOwnPropertyDescriptor(CustomerController.prototype, name)
    ?.value as object;
}

const view: NearbyFoodTrucksView = {
  total: 2,
  openCount: 1,
  foodTrucks: [
    {
      id: 1,
      shareSlug: 'takoyaki-dalin',
      name: '타코야끼 달인',
      status: 'preparing',
      locationLabel: '행복아파트 정문 앞',
      openTime: '16:00',
      closeTime: null,
      distanceM: 120,
      latitude: 37.1234567,
      longitude: 127.1234567,
    },
    {
      id: 2,
      shareSlug: 'street-tteokbokki',
      name: '길거리 떡볶이',
      status: 'open',
      locationLabel: null,
      openTime: null,
      closeTime: '20:00',
      distanceM: 280,
      latitude: 37.2,
      longitude: 127.2,
    },
  ],
};

describe('CustomerController', () => {
  it('findNearby 는 쿼리를 넘기고 명세의 키만 snake_case 로 답한다', async () => {
    const findNearby = vi.fn(async () => view);
    const controller = new CustomerController({
      findNearby,
    } as unknown as CustomerService);

    const result = await controller.findNearby({
      lat: 37.1,
      lng: 127.1,
      radius: 1500,
    });

    expect(findNearby).toHaveBeenCalledWith({
      lat: 37.1,
      lng: 127.1,
      radius: 1500,
    });
    expect(result).toEqual({
      total: 2,
      open_count: 1,
      food_trucks: [
        {
          id: 1,
          share_slug: 'takoyaki-dalin',
          name: '타코야끼 달인',
          status: 'preparing',
          location_label: '행복아파트 정문 앞',
          open_time: '16:00',
          close_time: null,
          distance_m: 120,
          latitude: 37.1234567,
          longitude: 127.1234567,
        },
        {
          id: 2,
          share_slug: 'street-tteokbokki',
          name: '길거리 떡볶이',
          status: 'open',
          location_label: null,
          open_time: null,
          close_time: '20:00',
          distance_m: 280,
          latitude: 37.2,
          longitude: 127.2,
        },
      ],
    });
    expect(Object.keys(result).sort()).toEqual([
      'food_trucks',
      'open_count',
      'total',
    ]);
    expect(Object.keys(result.food_trucks[0]).sort()).toEqual([
      'close_time',
      'distance_m',
      'id',
      'latitude',
      'location_label',
      'longitude',
      'name',
      'open_time',
      'share_slug',
      'status',
    ]);
  });

  it('findNearby 는 GET customer/food-trucks/nearby, 200, 메서드 가드 없음', () => {
    const method = handler('findNearby');

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      'customer/food-trucks/nearby',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
    expect(Reflect.getMetadata(GUARDS_METADATA, method)).toBeUndefined();
  });

  it('컨트롤러에는 요청 수 제한 가드(ThrottlerGuard)만 걸린다(인증 가드 없음)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, CustomerController)).toEqual([
      ThrottlerGuard,
    ]);
  });

  const detail: FoodTruckDetailView = {
    id: 3,
    name: '타코야끼 달인',
    description: '겉바속촉 타코야끼',
    status: 'open',
    locationLabel: '행복아파트 정문 앞',
    openTime: '16:00',
    closeTime: null,
    distanceM: 120,
    latitude: 37.1234567,
    longitude: 127.1234567,
    menus: [
      { id: 10, name: '타코야끼 8알', price: 5000, isSoldOut: true },
      { id: 11, name: '타코야끼 12알', price: 7000, isSoldOut: false },
    ],
  };

  it('findByShareSlug 는 lat·lng 를 위치로 넘기고 명세의 키만 snake_case 로 답한다', async () => {
    const findByShareSlug = vi.fn(async () => detail);
    const controller = new CustomerController({
      findByShareSlug,
    } as unknown as CustomerService);

    const result = await controller.findByShareSlug('a1b2c3d4e5', {
      lat: 37.1,
      lng: 127.1,
    });

    expect(findByShareSlug).toHaveBeenCalledWith('a1b2c3d4e5', {
      latitude: 37.1,
      longitude: 127.1,
    });
    expect(result).toEqual({
      id: 3,
      name: '타코야끼 달인',
      description: '겉바속촉 타코야끼',
      status: 'open',
      location_label: '행복아파트 정문 앞',
      open_time: '16:00',
      close_time: null,
      distance_m: 120,
      latitude: 37.1234567,
      longitude: 127.1234567,
      menus: [
        { id: 10, name: '타코야끼 8알', price: 5000, is_sold_out: true },
        { id: 11, name: '타코야끼 12알', price: 7000, is_sold_out: false },
      ],
    });
    expect(Object.keys(result).sort()).toEqual([
      'close_time',
      'description',
      'distance_m',
      'id',
      'latitude',
      'location_label',
      'longitude',
      'menus',
      'name',
      'open_time',
      'status',
    ]);
  });

  it('findByShareSlug 는 lat·lng 가 없으면 위치 null 로 넘긴다', async () => {
    const findByShareSlug = vi.fn(async () => detail);
    const controller = new CustomerController({
      findByShareSlug,
    } as unknown as CustomerService);

    await controller.findByShareSlug('a1b2c3d4e5', {});

    expect(findByShareSlug).toHaveBeenCalledWith('a1b2c3d4e5', null);
  });

  it('findByShareSlug 는 GET customer/food-trucks/:shareSlug, 200, 메서드 가드 없음', () => {
    const method = handler('findByShareSlug');

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      'customer/food-trucks/:shareSlug',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
    expect(Reflect.getMetadata(GUARDS_METADATA, method)).toBeUndefined();
  });

  it('nearby 를 :shareSlug 보다 먼저 선언한다(라우트 순서)', () => {
    const names = Object.getOwnPropertyNames(CustomerController.prototype);

    expect(names.indexOf('findNearby')).toBeLessThan(
      names.indexOf('findByShareSlug'),
    );
  });
});
