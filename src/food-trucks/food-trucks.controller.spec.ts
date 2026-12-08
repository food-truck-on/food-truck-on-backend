import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, NotFoundException, RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from '../users/user.model.js';
import { FoodTrucksController } from './food-trucks.controller.js';
import type { FoodTrucksService } from './food-trucks.service.js';

const user: User = {
  id: 5,
  provider: 'kakao',
  providerId: 'kakao-5',
  nickname: '사장님',
  refreshTokenHash: null,
  refreshTokenExpiresAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('FoodTrucksController', () => {
  it('register 는 현재 사용자 id 와 name 으로 등록하고 snake_case 로 답한다', async () => {
    const register = vi.fn(async () => ({
      id: 1,
      name: '타코야끼 달인',
      shareUrl: 'https://app.example.com/t/a1b2c3d4e5',
    }));
    const controller = new FoodTrucksController({
      register,
    } as unknown as FoodTrucksService);

    await expect(
      controller.register(user, { name: '타코야끼 달인' }),
    ).resolves.toEqual({
      id: 1,
      name: '타코야끼 달인',
      share_url: 'https://app.example.com/t/a1b2c3d4e5',
    });
    expect(register).toHaveBeenCalledWith(5, '타코야끼 달인');
  });

  it('register 는 JwtAuthGuard 를 쓰고 201 로 답한다', () => {
    const handler = Object.getOwnPropertyDescriptor(
      FoodTrucksController.prototype,
      'register',
    )?.value as object;

    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      JwtAuthGuard,
    ]);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(
      HttpStatus.CREATED,
    );
  });

  describe('getMine', () => {
    const base = {
      id: 1,
      name: '타코야끼 달인',
      shareUrl: 'https://app.example.com/t/a1b2c3d4e5',
    };

    it('현재 사용자 id 로 조회하고 오늘 세션을 snake_case 로 답한다', async () => {
      const getMine = vi.fn(async () => ({
        ...base,
        todaySession: {
          status: 'open' as const,
          locationLabel: '행복아파트 정문 앞',
          menuCount: 3,
        },
      }));
      const controller = new FoodTrucksController({
        getMine,
      } as unknown as FoodTrucksService);

      await expect(controller.getMine(user)).resolves.toEqual({
        id: 1,
        name: '타코야끼 달인',
        share_url: 'https://app.example.com/t/a1b2c3d4e5',
        today_session: {
          status: 'open',
          location_label: '행복아파트 정문 앞',
          menu_count: 3,
        },
      });
      expect(getMine).toHaveBeenCalledWith(5);
    });

    it('오늘 세션이 없으면 today_session 은 null', async () => {
      const controller = new FoodTrucksController({
        getMine: async () => ({ ...base, todaySession: null }),
      } as unknown as FoodTrucksService);

      await expect(controller.getMine(user)).resolves.toEqual({
        id: 1,
        name: '타코야끼 달인',
        share_url: 'https://app.example.com/t/a1b2c3d4e5',
        today_session: null,
      });
    });

    it('location_label 이 없으면 null 로 답한다', async () => {
      const controller = new FoodTrucksController({
        getMine: async () => ({
          ...base,
          todaySession: {
            status: 'preparing' as const,
            locationLabel: null,
            menuCount: 0,
          },
        }),
      } as unknown as FoodTrucksService);

      const result = await controller.getMine(user);

      expect(result.today_session).toEqual({
        status: 'preparing',
        location_label: null,
        menu_count: 0,
      });
    });

    it('서비스의 404 를 그대로 전파한다', async () => {
      const controller = new FoodTrucksController({
        getMine: async () => {
          throw new NotFoundException();
        },
      } as unknown as FoodTrucksService);

      await expect(controller.getMine(user)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('GET me 정적 경로이고 JwtAuthGuard 를 쓰며 200 으로 답한다', () => {
      const handler = Object.getOwnPropertyDescriptor(
        FoodTrucksController.prototype,
        'getMine',
      )?.value as object;

      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('me');
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
      ]);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(
        HttpStatus.OK,
      );
    });

    it("'me' 는 파라미터 경로보다 먼저 선언된다", () => {
      const names = Object.getOwnPropertyNames(FoodTrucksController.prototype);
      const meIndex = names.indexOf('getMine');
      const paramIndexes = names
        .filter((name) => {
          const value = Object.getOwnPropertyDescriptor(
            FoodTrucksController.prototype,
            name,
          )?.value as object | undefined;
          const path: unknown =
            typeof value === 'function'
              ? Reflect.getMetadata(PATH_METADATA, value)
              : undefined;
          return typeof path === 'string' && path.startsWith(':');
        })
        .map((name) => names.indexOf(name));

      expect(meIndex).toBeGreaterThanOrEqual(0);
      for (const index of paramIndexes) {
        expect(meIndex).toBeLessThan(index);
      }
    });
  });
});
