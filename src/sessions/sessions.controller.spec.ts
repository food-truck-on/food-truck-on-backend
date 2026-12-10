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
import type {
  SessionLocationView,
  SessionsService,
  TodaySessionView,
} from './sessions.service.js';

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
  openTime: null,
  closeTime: null,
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
      open_time: null,
      close_time: null,
      menu_count: 2,
      menus: [
        { id: 1, name: '타코야끼 8알' },
        { id: 3, name: '치즈 타코야끼' },
      ],
    });
    expect(Object.keys(result).sort()).toEqual([
      'close_time',
      'date',
      'id',
      'location_label',
      'menu_count',
      'menus',
      'open_time',
      'status',
    ]);
    expect(getToday).toHaveBeenCalledWith(3, 7);
  });

  it('getToday 는 영업 시간을 open_time·close_time 으로 그대로 답한다', async () => {
    const getToday = vi.fn(async () => ({
      ...view,
      openTime: '11:00',
      closeTime: '20:00',
    }));
    const controller = new SessionsController({
      getToday,
    } as unknown as SessionsService);

    const result = await controller.getToday(user, 3);

    expect(result).toMatchObject({ open_time: '11:00', close_time: '20:00' });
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

  it('setLocation 은 본문을 camelCase 로 넘기고 명세의 키만 snake_case 로 답한다', async () => {
    const locationView: SessionLocationView = {
      sessionId: 10,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      openTime: '11:00',
      closeTime: null,
    };
    const setLocation = vi.fn(async () => locationView);
    const controller = new SessionsController({
      setLocation,
    } as unknown as SessionsService);

    const result = await controller.setLocation(user, 10, {
      location_id: 4,
      location_label: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      open_time: '11:00',
      close_time: null,
    });

    expect(result).toEqual({
      session_id: 10,
      location_label: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      open_time: '11:00',
      close_time: null,
    });
    expect(setLocation).toHaveBeenCalledWith(10, 7, {
      locationId: 4,
      locationLabel: '행복아파트 정문 앞',
      latitude: 37.1234567,
      longitude: 127.1234567,
      openTime: '11:00',
      closeTime: null,
    });
  });

  it('setLocation 은 location_id 를 생략하면 null, 시간을 생략하면 undefined(유지)로 넘긴다', async () => {
    const setLocation = vi.fn(async () => ({
      sessionId: 10,
      locationLabel: '직접 입력',
      latitude: 1,
      longitude: 2,
      openTime: null,
      closeTime: null,
    }));
    const controller = new SessionsController({
      setLocation,
    } as unknown as SessionsService);

    await controller.setLocation(user, 10, {
      location_label: '직접 입력',
      latitude: 1,
      longitude: 2,
    });

    expect(setLocation).toHaveBeenCalledWith(10, 7, {
      locationId: null,
      locationLabel: '직접 입력',
      latitude: 1,
      longitude: 2,
      openTime: undefined,
      closeTime: undefined,
    });
  });

  it('setLocation 은 PUT sessions/:sessionId/location, 200 이다', () => {
    const method = handler('setLocation');

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.PUT,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      'sessions/:sessionId/location',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
  });
  it('open 은 현재 사용자로 오픈하고 명세의 키만 snake_case(opened_at ISO 문자열)로 답한다', async () => {
    const open = vi.fn(async () => ({
      id: 10,
      status: 'open' as const,
      openedAt: new Date('2026-12-09T02:00:00.000Z'),
      shareUrl: 'https://front.example.com/t/a1b2c3d4e5',
    }));
    const controller = new SessionsController({
      open,
    } as unknown as SessionsService);

    const result = await controller.open(user, 10);

    expect(result).toEqual({
      id: 10,
      status: 'open',
      opened_at: '2026-12-09T02:00:00.000Z',
      share_url: 'https://front.example.com/t/a1b2c3d4e5',
    });
    expect(Object.keys(result).sort()).toEqual([
      'id',
      'opened_at',
      'share_url',
      'status',
    ]);
    expect(open).toHaveBeenCalledWith(10, 7);
  });

  it('close 는 현재 사용자로 종료하고 { id, status } 만 답한다', async () => {
    const close = vi.fn(async () => ({ id: 10, status: 'closed' as const }));
    const controller = new SessionsController({
      close,
    } as unknown as SessionsService);

    const result = await controller.close(user, 10);

    expect(result).toEqual({ id: 10, status: 'closed' });
    expect(Object.keys(result).sort()).toEqual(['id', 'status']);
    expect(close).toHaveBeenCalledWith(10, 7);
  });

  it.each<['open' | 'close', string]>([
    ['open', 'sessions/:sessionId/open'],
    ['close', 'sessions/:sessionId/close'],
  ])('%s 는 POST %s, 200 이다', (name, path) => {
    const method = handler(name);

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(path);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
  });
});
