import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus } from '@nestjs/common';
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
});
