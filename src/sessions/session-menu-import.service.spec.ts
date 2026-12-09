import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Menu } from '../menus/menu.model.js';
import type { StoreSession } from './session.model.js';
import {
  SESSION_NOT_FOUND_MESSAGE,
  type SessionOwnershipService,
} from './session-ownership.service.js';
import {
  MenuImportRejectedError,
  type SessionsRepository,
} from './sessions.repository.js';
import {
  IMPORT_NOT_PREPARING_MESSAGE,
  SessionMenuImportService,
} from './session-menu-import.service.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const now = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
const TRUCK = 3;
const OWNER = 7;

function session(overrides: Partial<StoreSession> = {}): StoreSession {
  return {
    id: 10,
    foodTruckId: TRUCK,
    sessionDate: TODAY,
    status: 'preparing',
    locationId: null,
    locationLabel: null,
    latitude: null,
    longitude: null,
    openTime: null,
    closeTime: null,
    openedAt: null,
    closedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function menu(id: number, overrides: Partial<Menu> = {}): Menu {
  return {
    id,
    foodTruckId: TRUCK,
    name: `메뉴 ${id}`,
    price: 5000,
    soldOutDate: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(
  options: {
    current?: StoreSession;
    ownership?: Error;
    imported?: Menu[] | Error;
  } = {},
) {
  const assertOwnedSession = vi.fn(async () => {
    if (options.ownership) {
      throw options.ownership;
    }
    return options.current ?? session();
  });
  const importYesterdayMenus = vi.fn(async () => {
    if (options.imported instanceof Error) {
      throw options.imported;
    }
    return options.imported ?? [];
  });
  const service = new SessionMenuImportService(
    { assertOwnedSession } as unknown as SessionOwnershipService,
    { importYesterdayMenus } as unknown as SessionsRepository,
  );
  return { service, assertOwnedSession, importYesterdayMenus };
}

describe('SessionMenuImportService.importYesterday', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('소유·상태를 확인한 뒤 DB 함수를 한 번 불러 돌려받은 메뉴(id 순)를 그대로 응답한다', async () => {
    const ctx = setup({
      imported: [
        menu(1, { name: '현재 이름', price: 5500 }),
        menu(2, { name: '오늘 품절', price: 6000, soldOutDate: TODAY }),
        menu(100, { name: '다시 만든 메뉴', price: 7000 }),
      ],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view).toEqual({
      importedCount: 3,
      menus: [
        { id: 1, name: '현재 이름', price: 5500, isSoldOut: false },
        { id: 2, name: '오늘 품절', price: 6000, isSoldOut: true },
        { id: 100, name: '다시 만든 메뉴', price: 7000, isSoldOut: false },
      ],
    });
    expect(ctx.assertOwnedSession).toHaveBeenCalledWith(10, OWNER);
    expect(ctx.importYesterdayMenus).toHaveBeenCalledTimes(1);
    expect(ctx.importYesterdayMenus).toHaveBeenCalledWith(10);
  });

  it('품절은 오늘(KST) 날짜와 같을 때만이다(어제 품절은 품절 아님)', async () => {
    const ctx = setup({
      imported: [menu(1, { soldOutDate: '2026-12-08' })],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.menus[0]?.isSoldOut).toBe(false);
  });

  it('DB 함수가 빈 결과면(어제 세션·스냅샷 없음) 0건', async () => {
    const ctx = setup({ imported: [] });

    await expect(ctx.service.importYesterday(10, OWNER, now)).resolves.toEqual({
      importedCount: 0,
      menus: [],
    });
  });

  it.each(['open', 'closed'] as const)(
    '%s 세션이면 409 이고 DB 함수를 부르지 않는다',
    async (status) => {
      const ctx = setup({ current: session({ status }) });

      const error = await ctx.service
        .importYesterday(10, OWNER, now)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        IMPORT_NOT_PREPARING_MESSAGE,
      );
      expect(ctx.importYesterdayMenus).not.toHaveBeenCalled();
    },
  );

  it('DB 함수가 IMPORT_NOT_PREPARING 으로 거절하면(확인 뒤 오픈됨) 사전 검사와 같은 409', async () => {
    const ctx = setup({
      imported: new MenuImportRejectedError('IMPORT_NOT_PREPARING'),
    });

    const error = await ctx.service
      .importYesterday(10, OWNER, now)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      IMPORT_NOT_PREPARING_MESSAGE,
    );
  });

  it('DB 함수가 SESSION_NOT_FOUND 로 거절하면(확인 뒤 삭제) 소유 확인과 같은 404', async () => {
    const ctx = setup({
      imported: new MenuImportRejectedError('SESSION_NOT_FOUND'),
    });

    const error = await ctx.service
      .importYesterday(10, OWNER, now)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      SESSION_NOT_FOUND_MESSAGE,
    );
  });

  it('DB 함수 오류(500)는 그대로 전파한다', async () => {
    const failure = new InternalServerErrorException();
    const ctx = setup({ imported: failure });

    await expect(ctx.service.importYesterday(10, OWNER, now)).rejects.toBe(
      failure,
    );
  });

  it.each<[string, Error]>([
    ['403', new ForbiddenException()],
    ['404', new NotFoundException()],
  ])(
    '세션 소유자 확인이 %s 이면 DB 함수를 부르지 않는다',
    async (_label, failure) => {
      const ctx = setup({ ownership: failure });

      await expect(ctx.service.importYesterday(10, OWNER, now)).rejects.toBe(
        failure,
      );
      expect(ctx.importYesterdayMenus).not.toHaveBeenCalled();
    },
  );
});
