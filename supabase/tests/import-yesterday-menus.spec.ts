// import_yesterday_menus (20261209000000_create_session_rpc_functions.sql) 동작 테스트.
import type { PGliteInterface } from '@electric-sql/pglite';
import {
  insertMenu,
  insertSession,
  insertSessionMenu,
  insertTruck,
  one,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

interface MenuRow {
  id: number;
  food_truck_id: number;
  name: string;
  price: number;
  is_active: boolean;
  sold_out_date: string | null;
}

const MENU_COLUMNS =
  'id, food_truck_id, name, price, is_active, sold_out_date::text as sold_out_date';

const importMenus = (db: PGliteInterface, sessionId: number) =>
  rows<MenuRow>(db, `select ${MENU_COLUMNS} from import_yesterday_menus($1)`, [
    sessionId,
  ]);

/**
 * 어제 스냅샷 6행으로 세 가지 처리(그대로·되살리기·새로 만들기)를 모두 거치게 한다.
 *   snap1 타코(menu=taco)        ┐ 같은 menu_id → 한 묶음, 이미 판매 중 → 그대로
 *   snap2 타코옛이름(menu=taco)  ┘
 *   snap3 부리또(menu=burrito)   판매 중지 메뉴 → 되살리기(이름·가격·품절 날짜는 그대로)
 *   snap4 남의메뉴(menu=다른 트럭) 이 트럭 메뉴가 아님 → 새로 만들고 스냅샷을 새 메뉴로 잇기
 *   snap5·6 퀘사디아(menu=null)  null 끼리는 묶지 않음 → 각각 새로 만들기
 */
async function seedYesterday(db: PGliteInterface) {
  const { truckId } = await insertTruck(db, 'a');
  const { truckId: otherTruckId } = await insertTruck(db, 'b');
  const taco = await insertMenu(db, truckId, { name: '타코(신)', price: 5500 });
  const burrito = await insertMenu(db, truckId, {
    name: '부리또',
    price: 7500,
    isActive: false,
    soldOutDate: '2026-12-08',
  });
  const nacho = await insertMenu(db, truckId, { name: '나초', price: 3000 });
  const othersMenu = await insertMenu(db, otherTruckId, {
    name: '남의메뉴',
    price: 1000,
  });
  const yesterday = await insertSession(db, truckId, '2026-12-08', 'closed');
  const today = await insertSession(db, truckId, '2026-12-09');
  const snaps = [
    await insertSessionMenu(db, yesterday, taco, '타코', 5000),
    await insertSessionMenu(db, yesterday, taco, '타코옛이름', 4500),
    await insertSessionMenu(db, yesterday, burrito, '부리또', 7000),
    await insertSessionMenu(db, yesterday, othersMenu, '남의메뉴', 1000),
    await insertSessionMenu(db, yesterday, null, '퀘사디아', 6000),
    await insertSessionMenu(db, yesterday, null, '퀘사디아', 6000),
  ];
  return {
    truckId,
    otherTruckId,
    taco,
    burrito,
    nacho,
    othersMenu,
    yesterday,
    today,
    snaps,
  };
}

describe('import_yesterday_menus', () => {
  const db = useMigratedDb();

  const yesterdayLinks = (sessionId: number) =>
    rows<{ id: number; menu_id: number | null }>(
      db(),
      'select id, menu_id from session_menus where session_id = $1 order by id',
      [sessionId],
    );

  it('있는 메뉴는 그대로, 판매 중지 메뉴는 되살리고, 없는 메뉴는 새로 만들어 어제 스냅샷에 잇는다', async () => {
    const s = await seedYesterday(db());

    const result = await importMenus(db(), s.today);

    // 새 메뉴는 묶음 순서(첫 스냅샷 순서)대로 만들어진다: 남의메뉴 → 퀘사디아 → 퀘사디아
    const created = result.filter((m) => ![s.taco, s.burrito].includes(m.id));
    expect(created.map((m) => m.name)).toEqual([
      '남의메뉴',
      '퀘사디아',
      '퀘사디아',
    ]);
    const [copied, quesadilla1, quesadilla2] = created.map((m) => m.id);

    expect(result).toEqual([
      // 이미 판매 중: 스냅샷의 이름·가격으로 덮지 않는다.
      {
        id: s.taco,
        food_truck_id: s.truckId,
        name: '타코(신)',
        price: 5500,
        is_active: true,
        sold_out_date: null,
      },
      // 되살림: is_active 만 바뀐다(가격·품절 날짜 그대로).
      {
        id: s.burrito,
        food_truck_id: s.truckId,
        name: '부리또',
        price: 7500,
        is_active: true,
        sold_out_date: '2026-12-08',
      },
      {
        id: copied,
        food_truck_id: s.truckId,
        name: '남의메뉴',
        price: 1000,
        is_active: true,
        sold_out_date: null,
      },
      {
        id: quesadilla1,
        food_truck_id: s.truckId,
        name: '퀘사디아',
        price: 6000,
        is_active: true,
        sold_out_date: null,
      },
      {
        id: quesadilla2,
        food_truck_id: s.truckId,
        name: '퀘사디아',
        price: 6000,
        is_active: true,
        sold_out_date: null,
      },
    ]);
    // 결과는 id 순, 어제 스냅샷에 없던 나초는 포함하지 않는다.
    const ids = result.map((m) => m.id);
    expect(ids).toEqual(ids.toSorted((a, b) => a - b));
    expect(ids).not.toContain(s.nacho);

    expect(await yesterdayLinks(s.yesterday)).toEqual([
      { id: s.snaps[0], menu_id: s.taco },
      { id: s.snaps[1], menu_id: s.taco },
      { id: s.snaps[2], menu_id: s.burrito },
      { id: s.snaps[3], menu_id: copied },
      { id: s.snaps[4], menu_id: quesadilla1 },
      { id: s.snaps[5], menu_id: quesadilla2 },
    ]);

    // 다른 트럭의 메뉴는 건드리지 않는다.
    expect(
      await one<{ is_active: boolean; food_truck_id: number }>(
        db(),
        'select is_active, food_truck_id from menus where id = $1',
        [s.othersMenu],
      ),
    ).toEqual({ is_active: true, food_truck_id: s.otherTruckId });
  });

  it('두 번 실행해도 결과가 같고 메뉴를 더 만들지 않는다(멱등)', async () => {
    const s = await seedYesterday(db());

    const first = await importMenus(db(), s.today);
    const menusAfterFirst = await rows<MenuRow>(
      db(),
      `select ${MENU_COLUMNS} from menus order by id`,
    );
    const linksAfterFirst = await yesterdayLinks(s.yesterday);

    const second = await importMenus(db(), s.today);

    expect(second).toEqual(first);
    expect(
      await rows<MenuRow>(
        db(),
        `select ${MENU_COLUMNS} from menus order by id`,
      ),
    ).toEqual(menusAfterFirst);
    expect(await yesterdayLinks(s.yesterday)).toEqual(linksAfterFirst);
  });

  it('어제 세션이 없으면 빈 결과', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    await insertMenu(db(), truckId, { name: '타코', price: 5000 });
    // 이틀 전 세션은 어제가 아니다.
    const twoDaysAgo = await insertSession(
      db(),
      truckId,
      '2026-12-07',
      'closed',
    );
    await insertSessionMenu(db(), twoDaysAgo, null, '퀘사디아', 6000);
    const today = await insertSession(db(), truckId, '2026-12-09');

    expect(await importMenus(db(), today)).toEqual([]);
    expect(
      (
        await one<{ count: number }>(
          db(),
          'select count(*)::int as count from menus',
        )
      ).count,
    ).toBe(1);
  });

  it('어제 세션에 스냅샷이 없으면 빈 결과', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    await insertSession(db(), truckId, '2026-12-08', 'closed');
    const today = await insertSession(db(), truckId, '2026-12-09');

    expect(await importMenus(db(), today)).toEqual([]);
  });

  it('다른 트럭의 어제 세션은 쓰지 않는다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const { truckId: otherTruckId } = await insertTruck(db(), 'b');
    const othersYesterday = await insertSession(
      db(),
      otherTruckId,
      '2026-12-08',
      'closed',
    );
    await insertSessionMenu(db(), othersYesterday, null, '남의 스냅샷', 1000);
    const today = await insertSession(db(), truckId, '2026-12-09');

    expect(await importMenus(db(), today)).toEqual([]);
  });

  it('없는 세션이면 SESSION_NOT_FOUND', async () => {
    await expect(importMenus(db(), 999)).rejects.toMatchObject({
      code: 'P0001',
      message: 'SESSION_NOT_FOUND',
    });
  });

  it.each(['open', 'closed'] as const)(
    '%s 세션이면 IMPORT_NOT_PREPARING 이고 메뉴·스냅샷이 바뀌지 않는다',
    async (status) => {
      const s = await seedYesterday(db());
      await db().query('update store_sessions set status = $1 where id = $2', [
        status,
        s.today,
      ]);
      const menusBefore = await rows<MenuRow>(
        db(),
        `select ${MENU_COLUMNS} from menus order by id`,
      );
      const linksBefore = await yesterdayLinks(s.yesterday);

      await expect(importMenus(db(), s.today)).rejects.toMatchObject({
        code: 'P0001',
        message: 'IMPORT_NOT_PREPARING',
      });
      expect(
        await rows<MenuRow>(
          db(),
          `select ${MENU_COLUMNS} from menus order by id`,
        ),
      ).toEqual(menusBefore);
      expect(await yesterdayLinks(s.yesterday)).toEqual(linksBefore);
    },
  );
});
