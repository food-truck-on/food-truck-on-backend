// open_store_session (20261209000000_create_session_rpc_functions.sql) 동작 테스트.
import {
  insertMenu,
  insertSession,
  insertSessionMenu,
  insertTruck,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

interface SessionRow {
  id: number;
  status: string;
  opened_at: Date | null;
}

interface SnapshotRow {
  menu_id: number | null;
  name: string;
  price: number;
}

const OPENED_AT = '2026-12-09T01:00:00.000Z';

describe('open_store_session', () => {
  const db = useMigratedDb();

  const snapshots = (sessionId: number) =>
    rows<SnapshotRow>(
      db(),
      `select menu_id, name, price from session_menus
        where session_id = $1 order by id`,
      [sessionId],
    );

  const sessionState = async (sessionId: number) =>
    (
      await rows<SessionRow>(
        db(),
        'select id, status, opened_at from store_sessions where id = $1',
        [sessionId],
      )
    )[0];

  it('preparing 세션을 open 으로 바꾸고 판매 중 메뉴(품절 포함)만 id 순으로 스냅샷한다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const { truckId: otherTruckId } = await insertTruck(db(), 'b');
    const taco = await insertMenu(db(), truckId, { name: '타코', price: 5000 });
    await insertMenu(db(), truckId, {
      name: '부리또',
      price: 7000,
      isActive: false,
    });
    const nacho = await insertMenu(db(), truckId, {
      name: '나초',
      price: 3000,
      soldOutDate: '2026-12-09',
    });
    await insertMenu(db(), otherTruckId, { name: '남의 메뉴', price: 1000 });
    const sessionId = await insertSession(db(), truckId, '2026-12-09');

    const returned = await rows<SessionRow & { food_truck_id: number }>(
      db(),
      'select id, status, opened_at, food_truck_id from open_store_session($1, $2)',
      [sessionId, OPENED_AT],
    );

    expect(returned).toHaveLength(1);
    expect(returned[0]).toMatchObject({
      id: sessionId,
      status: 'open',
      food_truck_id: truckId,
    });
    expect(returned[0].opened_at?.toISOString()).toBe(OPENED_AT);
    const stored = await sessionState(sessionId);
    expect(stored.status).toBe('open');
    expect(stored.opened_at?.toISOString()).toBe(OPENED_AT);
    expect(await snapshots(sessionId)).toEqual([
      { menu_id: taco, name: '타코', price: 5000 },
      { menu_id: nacho, name: '나초', price: 3000 },
    ]);
  });

  it('이전 시도의 남은 스냅샷을 지우고 한 벌만 남긴다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const taco = await insertMenu(db(), truckId, { name: '타코', price: 5000 });
    const sessionId = await insertSession(db(), truckId, '2026-12-09');
    await insertSessionMenu(db(), sessionId, null, '남은 행', 1);

    await db().query('select * from open_store_session($1, $2)', [
      sessionId,
      OPENED_AT,
    ]);

    expect(await snapshots(sessionId)).toEqual([
      { menu_id: taco, name: '타코', price: 5000 },
    ]);
  });

  it('없는 세션이면 SESSION_NOT_FOUND', async () => {
    await expect(
      db().query('select * from open_store_session($1, $2)', [999, OPENED_AT]),
    ).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_NOT_FOUND' });
  });

  it.each(['open', 'closed'] as const)(
    '%s 세션이면 SESSION_NOT_PREPARING 이고 아무것도 바뀌지 않는다',
    async (status) => {
      const { truckId } = await insertTruck(db(), 'a');
      await insertMenu(db(), truckId, { name: '타코', price: 5000 });
      const sessionId = await insertSession(
        db(),
        truckId,
        '2026-12-09',
        status,
      );

      await expect(
        db().query('select * from open_store_session($1, $2)', [
          sessionId,
          OPENED_AT,
        ]),
      ).rejects.toMatchObject({
        code: 'P0001',
        message: 'SESSION_NOT_PREPARING',
      });
      expect((await sessionState(sessionId)).status).toBe(status);
      expect(await snapshots(sessionId)).toEqual([]);
    },
  );

  it('두 번째 오픈은 SESSION_NOT_PREPARING 이고 스냅샷은 한 벌 그대로다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    await insertMenu(db(), truckId, { name: '타코', price: 5000 });
    const sessionId = await insertSession(db(), truckId, '2026-12-09');
    await db().query('select * from open_store_session($1, $2)', [
      sessionId,
      OPENED_AT,
    ]);

    await expect(
      db().query('select * from open_store_session($1, now())', [sessionId]),
    ).rejects.toMatchObject({ message: 'SESSION_NOT_PREPARING' });
    expect(await snapshots(sessionId)).toHaveLength(1);
    expect((await sessionState(sessionId)).opened_at?.toISOString()).toBe(
      OPENED_AT,
    );
  });

  it.each([
    ['메뉴가 없으면', false],
    ['판매 중 메뉴가 없으면', true],
  ])(
    '%s SESSION_MENU_REQUIRED 이고 상태 변경·스냅샷 삭제가 모두 되돌아간다',
    async (_label, withInactiveMenu) => {
      const { truckId } = await insertTruck(db(), 'a');
      if (withInactiveMenu) {
        await insertMenu(db(), truckId, {
          name: '부리또',
          price: 7000,
          isActive: false,
        });
      }
      const sessionId = await insertSession(db(), truckId, '2026-12-09');
      // 함수는 상태를 open 으로 바꾸고 이 행을 지운 뒤에 예외를 던진다. 둘 다 되돌아가야 한다.
      await insertSessionMenu(db(), sessionId, null, '남은 행', 1);

      await expect(
        db().query('select * from open_store_session($1, $2)', [
          sessionId,
          OPENED_AT,
        ]),
      ).rejects.toMatchObject({
        code: 'P0001',
        message: 'SESSION_MENU_REQUIRED',
      });

      const stored = await sessionState(sessionId);
      expect(stored.status).toBe('preparing');
      expect(stored.opened_at).toBeNull();
      expect(await snapshots(sessionId)).toEqual([
        { menu_id: null, name: '남은 행', price: 1 },
      ]);
    },
  );
});
