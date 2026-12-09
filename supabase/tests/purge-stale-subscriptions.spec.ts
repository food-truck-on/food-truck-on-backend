// purge_stale_subscriptions 테스트: 오래된 주변 구독과 어디에도 쓰이지 않는 브라우저 구독 정리.
// 기준 시각(now() - p_days 일) 경계를 정확히 보려고, 행 넣기와 함수 호출을 한 트랜잭션에서 한다
// (트랜잭션 안에서는 now() 가 같은 값이다).
import type { PGliteInterface, Transaction } from '@electric-sql/pglite';
import {
  asRole,
  insertTruck,
  one,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

type Db = PGliteInterface | Transaction;

interface PurgeResult {
  nearby_deleted: number;
  push_deleted: number;
}

/** 기준(90일) 시각과 그 앞뒤. 트랜잭션 안에서 쓰면 함수가 계산하는 기준 시각과 정확히 같다. */
const AT_CUTOFF = `now() - interval '90 days'`;
const JUST_BEFORE_CUTOFF = `now() - interval '90 days' - interval '1 microsecond'`;
const JUST_AFTER_CUTOFF = `now() - interval '90 days' + interval '1 microsecond'`;
const LONG_AGO = `now() - interval '200 days'`;
const RECENT = `now() - interval '1 day'`;

/** 브라우저 구독을 넣는다. updated_at 은 SQL 식(insert 에는 updated_at 트리거가 돌지 않는다). */
async function insertPush(
  db: Db,
  key: string,
  updatedAt: string,
): Promise<number> {
  const row = await one<{ id: number }>(
    db as PGliteInterface,
    `insert into push_subscriptions (endpoint, p256dh, auth, created_at, updated_at)
     values ($1, 'p256dh', 'auth', ${updatedAt}, ${updatedAt}) returning id`,
    [`https://fcm.googleapis.com/fcm/send/${key}`],
  );
  return row.id;
}

async function insertNearby(
  db: Db,
  pushId: number,
  updatedAt: string,
): Promise<void> {
  await db.query(
    `insert into nearby_open_subscriptions
       (push_subscription_id, latitude, longitude, radius_m, created_at, updated_at)
     values ($1, 37.5, 127.0, 1000, ${updatedAt}, ${updatedAt})`,
    [pushId],
  );
}

async function insertTruckSubscription(
  db: Db,
  pushId: number,
  truckId: number,
): Promise<void> {
  await db.query(
    `insert into truck_open_subscriptions (push_subscription_id, food_truck_id)
     values ($1, $2)`,
    [pushId, truckId],
  );
}

async function purge(db: Db, days: number | null): Promise<PurgeResult> {
  return one<PurgeResult>(
    db as PGliteInterface,
    'select * from purge_stale_subscriptions($1)',
    [days],
  );
}

async function pushIds(db: PGliteInterface): Promise<number[]> {
  return (
    await rows<{ id: number }>(
      db,
      'select id from push_subscriptions order by id',
    )
  ).map((row) => row.id);
}

async function nearbyIds(db: PGliteInterface): Promise<number[]> {
  return (
    await rows<{ push_subscription_id: number }>(
      db,
      'select push_subscription_id from nearby_open_subscriptions order by 1',
    )
  ).map((row) => row.push_subscription_id);
}

const db = useMigratedDb();

describe('purge_stale_subscriptions', () => {
  it('주변 구독은 updated_at 이 기준 시각보다 이를 때만 지운다(기준 시각과 같으면 남긴다)', async () => {
    const ids = await db().transaction(async (tx) => {
      // 브라우저 구독은 최근 값이라 2단계에서 지워지지 않는다(주변 구독 경계만 본다).
      const before = await insertPush(tx, 'before', RECENT);
      const at = await insertPush(tx, 'at', RECENT);
      const after = await insertPush(tx, 'after', RECENT);
      await insertNearby(tx, before, JUST_BEFORE_CUTOFF);
      await insertNearby(tx, at, AT_CUTOFF);
      await insertNearby(tx, after, JUST_AFTER_CUTOFF);

      expect(await purge(tx, 90)).toEqual({
        nearby_deleted: 1,
        push_deleted: 0,
      });
      return { before, at, after };
    });

    expect(await nearbyIds(db())).toEqual([ids.at, ids.after]);
    expect(await pushIds(db())).toEqual([ids.before, ids.at, ids.after]);
  });

  it('주변 구독만 있던 브라우저 구독은 그 구독이 지워져 고아가 되고 오래됐을 때만 지운다', async () => {
    const ids = await db().transaction(async (tx) => {
      // 주변 구독도 브라우저 구독도 오래됨 → 둘 다 지운다.
      const stale = await insertPush(tx, 'stale', LONG_AGO);
      await insertNearby(tx, stale, LONG_AGO);
      // 주변 구독은 오래됐지만 브라우저 구독은 최근(다른 경로로 갱신됨) → 주변 구독만 지운다.
      const recentPush = await insertPush(tx, 'recent-push', RECENT);
      await insertNearby(tx, recentPush, LONG_AGO);
      // 주변 구독이 살아 있으면 브라우저 구독이 오래됐어도 남긴다(고아가 아님).
      const liveNearby = await insertPush(tx, 'live-nearby', LONG_AGO);
      await insertNearby(tx, liveNearby, RECENT);

      expect(await purge(tx, 90)).toEqual({
        nearby_deleted: 2,
        push_deleted: 1,
      });
      return { stale, recentPush, liveNearby };
    });

    expect(await pushIds(db())).toEqual([ids.recentPush, ids.liveNearby]);
    expect(await nearbyIds(db())).toEqual([ids.liveNearby]);
  });

  it('트럭 구독이 있는 브라우저 구독은 보관 기간과 무관하게 남긴다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const ids = await db().transaction(async (tx) => {
      // 트럭 구독만 있음, 아주 오래됨
      const truckOnly = await insertPush(tx, 'truck-only', LONG_AGO);
      await insertTruckSubscription(tx, truckOnly, truckId);
      // 트럭 구독 + 오래된 주변 구독 → 주변 구독만 지우고 브라우저 구독·트럭 구독은 남긴다.
      const both = await insertPush(tx, 'both', LONG_AGO);
      await insertTruckSubscription(tx, both, truckId);
      await insertNearby(tx, both, LONG_AGO);

      expect(await purge(tx, 90)).toEqual({
        nearby_deleted: 1,
        push_deleted: 0,
      });
      return { truckOnly, both };
    });

    expect(await pushIds(db())).toEqual([ids.truckOnly, ids.both]);
    expect(await nearbyIds(db())).toEqual([]);
    expect(
      await rows(
        db(),
        'select push_subscription_id from truck_open_subscriptions order by 1',
      ),
    ).toEqual([
      { push_subscription_id: ids.truckOnly },
      { push_subscription_id: ids.both },
    ]);
  });

  it('구독이 하나도 없는 브라우저 구독은 updated_at 이 기준 시각보다 이를 때만 지운다', async () => {
    const ids = await db().transaction(async (tx) => {
      const before = await insertPush(tx, 'before', JUST_BEFORE_CUTOFF);
      const at = await insertPush(tx, 'at', AT_CUTOFF);
      const recent = await insertPush(tx, 'recent', RECENT);

      expect(await purge(tx, 90)).toEqual({
        nearby_deleted: 0,
        push_deleted: 1,
      });
      return { before, at, recent };
    });

    expect(await pushIds(db())).toEqual([ids.at, ids.recent]);
  });

  it('p_days 만큼의 기준을 쓴다(1일이면 이틀 전 행을 지운다)', async () => {
    const pushId = await insertPush(db(), 'a', `now() - interval '2 days'`);
    await insertNearby(db(), pushId, `now() - interval '2 days'`);

    expect(await purge(db(), 3)).toEqual({
      nearby_deleted: 0,
      push_deleted: 0,
    });
    expect(await purge(db(), 1)).toEqual({
      nearby_deleted: 1,
      push_deleted: 1,
    });
    expect(await pushIds(db())).toEqual([]);
  });

  it('지울 것이 없으면 0, 0 을 돌려준다', async () => {
    expect(await purge(db(), 90)).toEqual({
      nearby_deleted: 0,
      push_deleted: 0,
    });
  });

  it.each([0, -1, null])(
    'p_days 가 %s 면 INVALID_RETENTION_DAYS 로 거절하고 아무것도 지우지 않는다',
    async (days) => {
      const pushId = await insertPush(db(), 'a', LONG_AGO);
      await insertNearby(db(), pushId, LONG_AGO);

      await expect(purge(db(), days)).rejects.toMatchObject({
        code: 'P0001',
        message: 'INVALID_RETENTION_DAYS',
      });
      expect(await pushIds(db())).toEqual([pushId]);
      expect(await nearbyIds(db())).toEqual([pushId]);
    },
  );

  it.each(['anon', 'authenticated'] as const)(
    '%s 역할은 실행할 수 없고 아무것도 지우지 않는다',
    async (role) => {
      const pushId = await insertPush(db(), 'a', LONG_AGO);
      await insertNearby(db(), pushId, LONG_AGO);

      await expect(
        asRole(db(), role, () => purge(db(), 90)),
      ).rejects.toMatchObject({
        code: '42501',
        message: 'permission denied for function purge_stale_subscriptions',
      });
      expect(await pushIds(db())).toEqual([pushId]);
    },
  );

  it('service_role 은 실행할 수 있다(RLS 를 우회해 지운다)', async () => {
    const pushId = await insertPush(db(), 'a', LONG_AGO);
    await insertNearby(db(), pushId, LONG_AGO);

    expect(await asRole(db(), 'service_role', () => purge(db(), 90))).toEqual({
      nearby_deleted: 1,
      push_deleted: 1,
    });
    expect(await pushIds(db())).toEqual([]);
  });
});

// 서버의 다시 구독(NOTIFICATION-1·2)은 supabase-js upsert(PostgREST `resolution=merge-duplicates`)로
// `insert ... on conflict (...) do update set <보낸 컬럼> = excluded.<컬럼>` 을 보낸다.
// 값이 같아도 do update 가 행을 갱신해 before update 트리거(set_updated_at)가 updated_at 을 지금으로 바꾸는지 확인한다.
describe('다시 구독하면 updated_at 이 갱신되어 보관 기간이 다시 시작된다', () => {
  const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/again';

  async function upsertPush(): Promise<number> {
    const row = await one<{ id: number }>(
      db(),
      `insert into push_subscriptions (endpoint, p256dh, auth)
       values ($1, 'p256dh', 'auth')
       on conflict (endpoint) do update
         set endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth
       returning id`,
      [ENDPOINT],
    );
    return row.id;
  }

  async function upsertNearby(pushId: number): Promise<void> {
    await db().query(
      `insert into nearby_open_subscriptions (push_subscription_id, latitude, longitude, radius_m)
       values ($1, 37.5, 127.0, 1000)
       on conflict (push_subscription_id) do update
         set push_subscription_id = excluded.push_subscription_id,
             latitude = excluded.latitude,
             longitude = excluded.longitude,
             radius_m = excluded.radius_m`,
      [pushId],
    );
  }

  async function isRecent(table: string, column: string, id: number) {
    return (
      await one<{ recent: boolean }>(
        db(),
        `select updated_at > now() - interval '1 minute' as recent
           from ${table} where ${column} = $1`,
        [id],
      )
    ).recent;
  }

  it('같은 값으로 브라우저 구독·주변 구독을 다시 보내면 둘 다 갱신되고 정리되지 않는다', async () => {
    const pushId = await insertPush(db(), 'again', LONG_AGO);
    await insertNearby(db(), pushId, LONG_AGO);
    expect(await isRecent('push_subscriptions', 'id', pushId)).toBe(false);
    expect(
      await isRecent(
        'nearby_open_subscriptions',
        'push_subscription_id',
        pushId,
      ),
    ).toBe(false);

    expect(await upsertPush()).toBe(pushId);
    await upsertNearby(pushId);

    expect(await isRecent('push_subscriptions', 'id', pushId)).toBe(true);
    expect(
      await isRecent(
        'nearby_open_subscriptions',
        'push_subscription_id',
        pushId,
      ),
    ).toBe(true);
    expect(await purge(db(), 90)).toEqual({
      nearby_deleted: 0,
      push_deleted: 0,
    });
  });

  it('트럭 구독을 다시 보내면(브라우저 구독 upsert) 브라우저 구독 updated_at 이 갱신된다', async () => {
    const pushId = await insertPush(db(), 'again', LONG_AGO);

    expect(await upsertPush()).toBe(pushId);

    expect(await isRecent('push_subscriptions', 'id', pushId)).toBe(true);
    expect(await purge(db(), 90)).toEqual({
      nearby_deleted: 0,
      push_deleted: 0,
    });
  });
});
