import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from '../users/user.model.js';
import { SessionsController } from './sessions.controller.js';
import type { SessionsService, TodaySessionView } from './sessions.service.js';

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

const view: TodaySessionView = {
  id: 10,
  date: '2026-12-09',
  status: 'preparing',
  locationLabel: null,
  menuCount: 2,
  menus: [
    { id: 1, name: '타코야끼 8알' },
    { id: 3, name: '치즈 타코야끼' },
  ],
};

function handler(name: keyof SessionsController): object {
  return Object.getOwnPropertyDescriptor(SessionsController.prototype, name)
    ?.value as object;
}

describe('SessionsController', () => {
  it('getToday 는 현재 사용자로 조회하고 명세의 키만 snake_case 로 답한다', async () => {
    const getToday = vi.fn(async () => view);
    const controller = new SessionsController({
      getToday,
    } as unknown as SessionsService);

    const result = await controller.getToday(user, 3);

    expect(result).toEqual({
      id: 10,
      date: '2026-12-09',
      status: 'preparing',
      location_label: null,
      menu_count: 2,
      menus: [
        { id: 1, name: '타코야끼 8알' },
        { id: 3, name: '치즈 타코야끼' },
      ],
    });
    expect(Object.keys(result).sort()).toEqual([
      'date',
      'id',
      'location_label',
      'menu_count',
      'menus',
      'status',
    ]);
    expect(getToday).toHaveBeenCalledWith(3, 7);
  });

  it('getToday 는 GET food-trucks/:foodTruckId/sessions/today, 200, JwtAuthGuard 다', () => {
    const method = handler('getToday');

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      'food-trucks/:foodTruckId/sessions/today',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
    expect(Reflect.getMetadata(GUARDS_METADATA, SessionsController)).toEqual([
      JwtAuthGuard,
    ]);
  });
});
