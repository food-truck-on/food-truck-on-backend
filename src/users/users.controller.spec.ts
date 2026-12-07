import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from './user.model.js';
import { UsersController } from './users.controller.js';
import type { UsersService } from './users.service.js';

const user: User = {
  id: 5,
  provider: 'google',
  providerId: 'google-5',
  nickname: '사장님',
  refreshTokenHash: null,
  refreshTokenExpiresAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('UsersController', () => {
  it('withdraw 는 현재 사용자 id 로 UsersService.withdraw 를 호출한다', async () => {
    const withdraw = vi.fn(async () => undefined);
    const controller = new UsersController({
      withdraw,
    } as unknown as UsersService);

    await expect(controller.withdraw(user)).resolves.toBeUndefined();
    expect(withdraw).toHaveBeenCalledWith(5);
  });

  it('withdraw 는 JwtAuthGuard 를 쓰고 204 로 답한다', () => {
    const handler = Object.getOwnPropertyDescriptor(
      UsersController.prototype,
      'withdraw',
    )?.value as object;

    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      JwtAuthGuard,
    ]);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(
      HttpStatus.NO_CONTENT,
    );
  });
});
