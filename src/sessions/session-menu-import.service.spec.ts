import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { CreateMenuInput, Menu } from '../menus/menu.model.js';
import type { MenusRepository } from '../menus/menus.repository.js';
import type { SessionMenu, StoreSession } from './session.model.js';
import type { SessionOwnershipService } from './session-ownership.service.js';
import type { SessionsRepository } from './sessions.repository.js';
import {
  groupSnapshots,
  IMPORT_NOT_PREPARING_MESSAGE,
  SessionMenuImportService,
} from './session-menu-import.service.js';

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const now = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
const YESTERDAY = '2026-12-08';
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

function snapshot(
  id: number,
  menuId: number | null,
  name = `스냅샷 ${id}`,
  price = 4000,
): SessionMenu {
  return { id, sessionId: 9, menuId, name, price, createdAt: new Date() };
}

/**
 * 메모리 상태로 동작하는 가짜 저장소들. 어제 세션 id 는 9.
 * `menus`·`snapshots` 를 그대로 바꾸므로 같은 setup 으로 두 번 부르면 멱등성을 볼 수 있다.
 */
function setup(
  options: {
    current?: StoreSession;
    ownership?: Error;
    yesterday?: StoreSession | null;
    menus?: Menu[];
    snapshots?: SessionMenu[];
  } = {},
) {
  const menus = new Map((options.menus ?? []).map((m) => [m.id, { ...m }]));
  const snapshots = (options.snapshots ?? []).map((s) => ({ ...s }));
  let nextMenuId = 100;

  const assertOwnedSession = vi.fn(async () => {
    if (options.ownership) {
      throw options.ownership;
    }
    return options.current ?? session();
  });
  const findByFoodTruckAndDate = vi.fn(async () =>
    options.yesterday === undefined
      ? session({ id: 9, sessionDate: YESTERDAY, status: 'closed' })
      : options.yesterday,
  );
  const listSessionMenus = vi.fn(async (sessionId: number) =>
    snapshots
      .filter((s) => s.sessionId === sessionId)
      .sort((a, b) => a.id - b.id)
      .map((s) => ({ ...s })),
  );
  const linkSessionMenus = vi.fn(
    async (sessionId: number, ids: number[], menuId: number) => {
      let count = 0;
      for (const s of snapshots) {
        if (s.sessionId === sessionId && ids.includes(s.id)) {
          s.menuId = menuId;
          count += 1;
        }
      }
      return count;
    },
  );
  const findByFoodTruck = vi.fn(async (foodTruckId: number) =>
    [...menus.values()]
      .filter((m) => m.foodTruckId === foodTruckId)
      .sort((a, b) => a.id - b.id)
      .map((m) => ({ ...m })),
  );
  const activateInFoodTruck = vi.fn(
    async (foodTruckId: number, ids: number[]) => {
      const updated: Menu[] = [];
      for (const id of ids) {
        const m = menus.get(id);
        if (m && m.foodTruckId === foodTruckId) {
          m.isActive = true;
          updated.push({ ...m });
        }
      }
      return updated;
    },
  );
  const create = vi.fn(async (input: CreateMenuInput) => {
    const created = menu(nextMenuId, { ...input });
    nextMenuId += 1;
    menus.set(created.id, created);
    return { ...created };
  });
  const deleteInFoodTruck = vi.fn(async (_truck: number, id: number) => {
    const deleted = menus.delete(id);
    for (const s of snapshots) {
      if (s.menuId === id) {
        s.menuId = null; // on delete set null
      }
    }
    return deleted;
  });

  const service = new SessionMenuImportService(
    { assertOwnedSession } as unknown as SessionOwnershipService,
    {
      findByFoodTruckAndDate,
      listSessionMenus,
      linkSessionMenus,
    } as unknown as SessionsRepository,
    {
      findByFoodTruck,
      activateInFoodTruck,
      create,
      deleteInFoodTruck,
    } as unknown as MenusRepository,
  );
  return {
    service,
    menus,
    snapshots,
    assertOwnedSession,
    findByFoodTruckAndDate,
    listSessionMenus,
    linkSessionMenus,
    findByFoodTruck,
    activateInFoodTruck,
    create,
    deleteInFoodTruck,
  };
}

describe('groupSnapshots', () => {
  it('같은 menu_id 는 한 묶음(첫 스냅샷의 이름·가격), null 은 각자 한 묶음, 스냅샷 id 순', () => {
    const groups = groupSnapshots([
      snapshot(4, 1, '나중', 9000),
      snapshot(2, 1, '먼저', 5000),
      snapshot(3, null, '삭제됨 A'),
      snapshot(5, null, '삭제됨 B'),
    ]);

    expect(groups).toEqual([
      { menuId: 1, name: '먼저', price: 5000, sessionMenuIds: [2, 4] },
      { menuId: null, name: '삭제됨 A', price: 4000, sessionMenuIds: [3] },
      { menuId: null, name: '삭제됨 B', price: 4000, sessionMenuIds: [5] },
    ]);
  });
});

describe('SessionMenuImportService.importYesterday', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('비활성은 되살리고(이름·가격은 현재 값), 판매 중은 그대로, 지워진 건 스냅샷 값으로 만들어 잇는다', async () => {
    const ctx = setup({
      menus: [
        menu(1, { name: '현재 이름', price: 5500, isActive: false }),
        menu(2, { name: '판매 중', price: 6000 }),
        menu(3, { name: '어제 안 판 메뉴', isActive: false }),
      ],
      snapshots: [
        snapshot(21, 1, '어제 이름', 5000),
        snapshot(22, 2, '판매 중', 6000),
        snapshot(23, null, '지워진 메뉴', 7000),
      ],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view).toEqual({
      importedCount: 3,
      menus: [
        { id: 1, name: '현재 이름', price: 5500, isSoldOut: false },
        { id: 2, name: '판매 중', price: 6000, isSoldOut: false },
        { id: 100, name: '지워진 메뉴', price: 7000, isSoldOut: false },
      ],
    });
    expect(ctx.assertOwnedSession).toHaveBeenCalledWith(10, OWNER);
    expect(ctx.findByFoodTruckAndDate).toHaveBeenCalledWith(TRUCK, YESTERDAY);
    expect(ctx.listSessionMenus).toHaveBeenCalledWith(9);
    // 판매 중인 2 는 쓰지 않고, 비활성 1 만 되살린다
    expect(ctx.activateInFoodTruck).toHaveBeenCalledWith(TRUCK, [1]);
    expect(ctx.menus.get(1)).toMatchObject({
      name: '현재 이름',
      price: 5500,
      isActive: true,
    });
    // 어제 스냅샷에 없던 3 은 그대로 비활성
    expect(ctx.menus.get(3)?.isActive).toBe(false);
    expect(ctx.create).toHaveBeenCalledWith({
      foodTruckId: TRUCK,
      name: '지워진 메뉴',
      price: 7000,
    });
    expect(ctx.linkSessionMenus).toHaveBeenCalledWith(9, [23], 100);
    expect(ctx.snapshots.find((s) => s.id === 23)?.menuId).toBe(100);
    expect(ctx.deleteInFoodTruck).not.toHaveBeenCalled();
  });

  it('다시 불러도 메뉴를 또 만들지 않는다(멱등)', async () => {
    const ctx = setup({
      menus: [menu(1, { isActive: false })],
      snapshots: [snapshot(21, 1), snapshot(22, null, '지워진 메뉴', 7000)],
    });

    const first = await ctx.service.importYesterday(10, OWNER, now);
    const second = await ctx.service.importYesterday(10, OWNER, now);

    expect(second).toEqual(first);
    expect(first.menus.map((m) => m.id)).toEqual([1, 100]);
    expect(ctx.create).toHaveBeenCalledTimes(1);
    expect(ctx.menus.size).toBe(2);
    // 두 번째는 모두 판매 중이라 쓰기가 없다
    expect(ctx.activateInFoodTruck).toHaveBeenLastCalledWith(TRUCK, []);
  });

  it('같은 menu_id 스냅샷이 여러 개면 한 번만 처리하고 한 번만 센다', async () => {
    const ctx = setup({
      menus: [menu(1, { isActive: false })],
      snapshots: [snapshot(21, 1), snapshot(22, 1), snapshot(23, 1)],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.importedCount).toBe(1);
    expect(view.menus.map((m) => m.id)).toEqual([1]);
    expect(ctx.activateInFoodTruck).toHaveBeenCalledWith(TRUCK, [1]);
  });

  it('menu_id 가 있지만 그 트럭 메뉴에서 찾을 수 없으면 새로 만들고 그 menu_id 의 스냅샷을 모두 잇는다', async () => {
    const ctx = setup({
      menus: [menu(8, { foodTruckId: 99 })],
      snapshots: [snapshot(21, 8, '남의 메뉴?', 3000), snapshot(22, 8)],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.menus).toEqual([
      { id: 100, name: '남의 메뉴?', price: 3000, isSoldOut: false },
    ]);
    expect(ctx.linkSessionMenus).toHaveBeenCalledWith(9, [21, 22], 100);
    expect(ctx.menus.get(8)).toMatchObject({ foodTruckId: 99 });
  });

  it('읽은 뒤 되살릴 메뉴가 지워졌으면 스냅샷 값으로 새로 만든다', async () => {
    const ctx = setup({
      menus: [menu(1, { isActive: false })],
      snapshots: [snapshot(21, 1, '어제 이름', 5000)],
    });
    ctx.activateInFoodTruck.mockImplementationOnce(async () => {
      await ctx.deleteInFoodTruck(TRUCK, 1);
      return [];
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.menus).toEqual([
      { id: 100, name: '어제 이름', price: 5000, isSoldOut: false },
    ]);
    expect(ctx.snapshots[0].menuId).toBe(100);
  });

  it('결과는 메뉴 id 오름차순이다', async () => {
    const ctx = setup({
      menus: [menu(5), menu(2, { isActive: false })],
      snapshots: [snapshot(21, null), snapshot(22, 5), snapshot(23, 2)],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.menus.map((m) => m.id)).toEqual([2, 5, 100]);
  });

  it('is_sold_out 은 오늘(KST) 품절로 바꾼 메뉴만 true 다', async () => {
    const ctx = setup({
      menus: [
        menu(1, { soldOutDate: TODAY, isActive: false }),
        menu(2, { soldOutDate: YESTERDAY }),
      ],
      snapshots: [snapshot(21, 1), snapshot(22, 2)],
    });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view.menus.map((m) => [m.id, m.isSoldOut])).toEqual([
      [1, true],
      [2, false],
    ]);
    // 품절 날짜는 그대로 둔다
    expect(ctx.menus.get(1)?.soldOutDate).toBe(TODAY);
  });

  it.each(['open', 'closed'] as const)(
    '세션이 %s 이면 409, 아무것도 읽거나 쓰지 않는다',
    async (status) => {
      const ctx = setup({ current: session({ status }) });

      const error = await ctx.service
        .importYesterday(10, OWNER, now)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        IMPORT_NOT_PREPARING_MESSAGE,
      );
      expect(ctx.findByFoodTruckAndDate).not.toHaveBeenCalled();
      expect(ctx.create).not.toHaveBeenCalled();
      expect(ctx.activateInFoodTruck).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['404', new NotFoundException()],
    ['403', new ForbiddenException()],
  ])('소유자 확인이 %s 이면 그대로 던지고 쓰지 않는다', async (_label, err) => {
    const ctx = setup({
      ownership: err,
      menus: [menu(1, { isActive: false })],
    });

    await expect(ctx.service.importYesterday(10, OWNER, now)).rejects.toBe(err);

    expect(ctx.findByFoodTruckAndDate).not.toHaveBeenCalled();
    expect(ctx.activateInFoodTruck).not.toHaveBeenCalled();
    expect(ctx.create).not.toHaveBeenCalled();
    expect(ctx.linkSessionMenus).not.toHaveBeenCalled();
  });

  it('어제 세션이 없으면 0건, 메뉴를 읽거나 쓰지 않는다', async () => {
    const ctx = setup({ yesterday: null });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view).toEqual({ importedCount: 0, menus: [] });
    expect(ctx.listSessionMenus).not.toHaveBeenCalled();
    expect(ctx.findByFoodTruck).not.toHaveBeenCalled();
  });

  it('어제 세션 스냅샷이 비면(오픈하지 않음) 0건', async () => {
    const ctx = setup({ menus: [menu(1, { isActive: false })], snapshots: [] });

    const view = await ctx.service.importYesterday(10, OWNER, now);

    expect(view).toEqual({ importedCount: 0, menus: [] });
    expect(ctx.findByFoodTruck).not.toHaveBeenCalled();
    expect(ctx.menus.get(1)?.isActive).toBe(false);
  });

  it.each([
    ['월 경계', '2026-12-01', '2026-11-30'],
    ['연 경계', '2027-01-01', '2026-12-31'],
    ['윤년 2월', '2028-03-01', '2028-02-29'],
  ])(
    '어제는 세션 날짜의 하루 전이다 (%s)',
    async (_label, sessionDate, expected) => {
      const ctx = setup({ current: session({ sessionDate }), yesterday: null });

      await ctx.service.importYesterday(10, OWNER, now);

      expect(ctx.findByFoodTruckAndDate).toHaveBeenCalledWith(TRUCK, expected);
    },
  );

  describe('중간 실패', () => {
    let logError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    it('되살리기 실패면 500(원문 없음), 만들지 않는다', async () => {
      const ctx = setup({
        menus: [menu(1, { isActive: false })],
        snapshots: [snapshot(21, 1), snapshot(22, null)],
      });
      ctx.activateInFoodTruck.mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const error = await ctx.service
        .importYesterday(10, OWNER, now)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
      expect(ctx.create).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining('sessionId=10'),
      );
    });

    it('두 번째 생성이 실패하면 500, 첫 번째는 남고 다시 부르면 나머지만 만든다', async () => {
      const ctx = setup({
        snapshots: [
          snapshot(21, null, 'A', 1000),
          snapshot(22, null, 'B', 2000),
        ],
      });
      const create = ctx.create.getMockImplementation();
      ctx.create
        .mockImplementationOnce(async (input) => create!(input))
        .mockRejectedValueOnce(new Error('insert (secret detail)'));

      await expect(
        ctx.service.importYesterday(10, OWNER, now),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect([...ctx.menus.values()].map((m) => m.name)).toEqual(['A']);
      expect(ctx.snapshots.map((s) => s.menuId)).toEqual([100, null]);

      const view = await ctx.service.importYesterday(10, OWNER, now);

      expect(view.menus.map((m) => [m.id, m.name])).toEqual([
        [100, 'A'],
        [101, 'B'],
      ]);
      expect([...ctx.menus.values()].map((m) => m.name)).toEqual(['A', 'B']);
    });

    it('잇기가 실패하면 만든 메뉴를 지우고 500, 다시 부르면 한 벌만 생긴다', async () => {
      const ctx = setup({ snapshots: [snapshot(21, null, 'A', 1000)] });
      ctx.linkSessionMenus.mockRejectedValueOnce(
        new Error('update (secret detail)'),
      );

      await expect(
        ctx.service.importYesterday(10, OWNER, now),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(ctx.deleteInFoodTruck).toHaveBeenCalledWith(TRUCK, 100);
      expect(ctx.menus.size).toBe(0);
      expect(ctx.snapshots[0].menuId).toBeNull();

      const view = await ctx.service.importYesterday(10, OWNER, now);

      expect(view.menus).toEqual([
        { id: 101, name: 'A', price: 1000, isSoldOut: false },
      ]);
      expect(ctx.menus.size).toBe(1);
    });

    it.each([
      ['0행', 0],
      ['일부만', 1],
    ])(
      '이은 행이 스냅샷 수보다 적으면(%s) 잇기 실패처럼 만든 메뉴를 지우고 500',
      async (_label, linked) => {
        // 첫 묶음은 스냅샷 21·22(같은 menu_id, 그 트럭 메뉴가 아님) 두 행을 이어야 한다
        const ctx = setup({
          menus: [menu(8, { foodTruckId: 99 })],
          snapshots: [
            snapshot(21, 8, 'A', 1000),
            snapshot(22, 8),
            snapshot(23, null, 'B'),
          ],
        });
        ctx.linkSessionMenus.mockResolvedValueOnce(linked);

        const error = await ctx.service
          .importYesterday(10, OWNER, now)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(InternalServerErrorException);
        expect(ctx.deleteInFoodTruck).toHaveBeenCalledWith(TRUCK, 100);
        expect(ctx.menus.has(100)).toBe(false);
        // 두 번째 묶음은 만들지 않는다
        expect(ctx.create).toHaveBeenCalledTimes(1);
        expect(logError).toHaveBeenCalledWith(
          expect.stringContaining('행 수 부족'),
        );
      },
    );

    it('이은 행 수가 같으면(묶음에 스냅샷 여럿) 성공이다', async () => {
      const ctx = setup({
        menus: [menu(8, { foodTruckId: 99 })],
        snapshots: [snapshot(21, 8), snapshot(22, 8)],
      });

      const view = await ctx.service.importYesterday(10, OWNER, now);

      expect(view.importedCount).toBe(1);
      expect(ctx.deleteInFoodTruck).not.toHaveBeenCalled();
    });

    it('잇기와 보상 삭제가 모두 실패해도 500 이고 로그를 남긴다', async () => {
      const ctx = setup({ snapshots: [snapshot(21, null, 'A', 1000)] });
      ctx.linkSessionMenus.mockRejectedValueOnce(new Error('link (secret)'));
      ctx.deleteInFoodTruck.mockRejectedValueOnce(new Error('delete (secret)'));

      await expect(
        ctx.service.importYesterday(10, OWNER, now),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining('중복 생성될 수 있음'),
      );
    });
  });
});
