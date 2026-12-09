import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from '../users/user.model.js';
import { MenusController } from './menus.controller.js';
import type { MenusService, MenuView } from './menus.service.js';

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

const view: MenuView = {
  id: 1,
  name: '타코야끼 8알',
  price: 5000,
  isSoldOut: true,
  isActive: false,
};

const response = {
  id: 1,
  name: '타코야끼 8알',
  price: 5000,
  is_sold_out: true,
  is_active: false,
};

function handler(name: keyof MenusController): object {
  return Object.getOwnPropertyDescriptor(MenusController.prototype, name)
    ?.value as object;
}

describe('MenusController', () => {
  it('list 는 현재 사용자로 조회하고 명세의 키만 답한다', async () => {
    const list = vi.fn(async () => [view]);
    const controller = new MenusController({
      list,
    } as unknown as MenusService);

    const result = await controller.list(user, 3);

    expect(result).toEqual([response]);
    expect(Object.keys(result[0]).sort()).toEqual([
      'id',
      'is_active',
      'is_sold_out',
      'name',
      'price',
    ]);
    expect(list).toHaveBeenCalledWith(3, 7);
  });

  it('add 는 본문의 이름·가격으로 추가한다', async () => {
    const add = vi.fn(async () => view);
    const controller = new MenusController({
      add,
    } as unknown as MenusService);

    await expect(
      controller.add(user, 3, { name: '타코야끼 8알', price: 5000 }),
    ).resolves.toEqual(response);
    expect(add).toHaveBeenCalledWith(3, 7, {
      name: '타코야끼 8알',
      price: 5000,
    });
  });

  it('update 는 snake_case 본문을 서비스 값으로 바꿔 넘긴다', async () => {
    const update = vi.fn(async () => view);
    const controller = new MenusController({
      update,
    } as unknown as MenusService);

    await expect(
      controller.update(user, 3, 1, {
        name: '타코야끼 8알',
        price: 5000,
        is_sold_out: true,
        is_active: false,
      }),
    ).resolves.toEqual(response);
    expect(update).toHaveBeenCalledWith(3, 7, 1, {
      name: '타코야끼 8알',
      price: 5000,
      isSoldOut: true,
      isActive: false,
    });
  });

  it('update 는 is_active 가 없으면 undefined 로 넘긴다', async () => {
    const update = vi.fn(async () => view);
    const controller = new MenusController({
      update,
    } as unknown as MenusService);

    await controller.update(user, 3, 1, {
      name: '타코야끼 8알',
      price: 5000,
      is_sold_out: false,
    });

    expect(update).toHaveBeenCalledWith(3, 7, 1, {
      name: '타코야끼 8알',
      price: 5000,
      isSoldOut: false,
      isActive: undefined,
    });
  });

  it('remove 는 트럭·사용자·메뉴 id 로 지운다', async () => {
    const remove = vi.fn(async () => undefined);
    const controller = new MenusController({
      remove,
    } as unknown as MenusService);

    await expect(controller.remove(user, 3, 5)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith(3, 7, 5);
  });

  it('toggleSoldOut 은 트럭·사용자·메뉴 id 로 토글하고 명세의 키만 답한다', async () => {
    const toggleSoldOut = vi.fn(async () => ({
      id: 1,
      name: '타코야끼 8알',
      isSoldOut: true,
      soldOutDate: '2026-12-09',
    }));
    const controller = new MenusController({
      toggleSoldOut,
    } as unknown as MenusService);

    const result = await controller.toggleSoldOut(user, 3, 1);

    expect(result).toEqual({
      id: 1,
      name: '타코야끼 8알',
      is_sold_out: true,
      sold_out_date: '2026-12-09',
    });
    expect(Object.keys(result).sort()).toEqual([
      'id',
      'is_sold_out',
      'name',
      'sold_out_date',
    ]);
    expect(toggleSoldOut).toHaveBeenCalledWith(3, 7, 1);
  });

  it('toggleSoldOut 은 해제되면 sold_out_date 를 null 로 답한다', async () => {
    const controller = new MenusController({
      toggleSoldOut: vi.fn(async () => ({
        id: 1,
        name: '타코야끼 8알',
        isSoldOut: false,
        soldOutDate: null,
      })),
    } as unknown as MenusService);

    await expect(controller.toggleSoldOut(user, 3, 1)).resolves.toEqual({
      id: 1,
      name: '타코야끼 8알',
      is_sold_out: false,
      sold_out_date: null,
    });
  });

  it('컨트롤러 전체에 JwtAuthGuard 를 쓰고 경로는 food-trucks/:foodTruckId/menus', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, MenusController)).toEqual([
      JwtAuthGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, MenusController)).toBe(
      'food-trucks/:foodTruckId/menus',
    );
  });

  it.each<[keyof MenusController, RequestMethod, string, HttpStatus]>([
    ['list', RequestMethod.GET, '/', HttpStatus.OK],
    ['add', RequestMethod.POST, '/', HttpStatus.CREATED],
    ['update', RequestMethod.PUT, ':menuId', HttpStatus.OK],
    ['remove', RequestMethod.DELETE, ':menuId', HttpStatus.NO_CONTENT],
    ['toggleSoldOut', RequestMethod.PUT, ':menuId/sold-out', HttpStatus.OK],
  ])(
    '%s 는 메서드·경로·상태 코드가 명세와 같다',
    (name, method, path, code) => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler(name))).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler(name))).toBe(path);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler(name))).toBe(code);
    },
  );
});
