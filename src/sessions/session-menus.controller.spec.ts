import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { User } from '../users/user.model.js';
import type { SessionMenuImportService } from './session-menu-import.service.js';
import { SessionMenusController } from './session-menus.controller.js';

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

describe('SessionMenusController', () => {
  it('importYesterday 는 현재 사용자로 가져오고 명세의 키만 snake_case 로 답한다', async () => {
    const importYesterday = vi.fn(async () => ({
      importedCount: 2,
      menus: [
        { id: 1, name: '타코야끼 8알', price: 5000, isSoldOut: false },
        { id: 4, name: '치즈 타코야끼', price: 6000, isSoldOut: true },
      ],
    }));
    const controller = new SessionMenusController({
      importYesterday,
    } as unknown as SessionMenuImportService);

    const result = await controller.importYesterday(user, 10);

    expect(result).toEqual({
      imported_count: 2,
      menus: [
        { id: 1, name: '타코야끼 8알', price: 5000, is_sold_out: false },
        { id: 4, name: '치즈 타코야끼', price: 6000, is_sold_out: true },
      ],
    });
    expect(Object.keys(result).sort()).toEqual(['imported_count', 'menus']);
    expect(Object.keys(result.menus[0]).sort()).toEqual([
      'id',
      'is_sold_out',
      'name',
      'price',
    ]);
    expect(importYesterday).toHaveBeenCalledWith(10, 7);
  });

  it('0건이면 { imported_count: 0, menus: [] }', async () => {
    const controller = new SessionMenusController({
      importYesterday: vi.fn(async () => ({ importedCount: 0, menus: [] })),
    } as unknown as SessionMenuImportService);

    await expect(controller.importYesterday(user, 10)).resolves.toEqual({
      imported_count: 0,
      menus: [],
    });
  });

  it('POST sessions/:sessionId/menus/import-yesterday, 200, JwtAuthGuard 다', () => {
    const method = Object.getOwnPropertyDescriptor(
      SessionMenusController.prototype,
      'importYesterday',
    )?.value as object;

    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      'sessions/:sessionId/menus/import-yesterday',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(HttpStatus.OK);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, SessionMenusController),
    ).toEqual([JwtAuthGuard]);
  });
});
