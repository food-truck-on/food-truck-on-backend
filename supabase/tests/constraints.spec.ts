// 테이블 제약 테스트: check · unique · on delete cascade · updated_at 트리거.
// 서버가 23505 의 제약 이름으로 분기하는 곳(food_trucks_owner_id_key 등)은 이름까지 확인한다.
import type { PGliteInterface } from '@electric-sql/pglite';
import {
  insertMenu,
  insertSession,
  insertSessionMenu,
  insertTruck,
  insertUser,
  one,
  useMigratedDb,
} from './pglite-harness.js';

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const NOT_NULL_VIOLATION = '23502';

const count = async (db: PGliteInterface, table: string) =>
  (await one<{ n: number }>(db, `select count(*)::int as n from ${table}`)).n;

async function insertPushSubscription(
  db: PGliteInterface,
  endpoint = 'https://fcm.googleapis.com/fcm/send/abc',
): Promise<number> {
  const row = await one<{ id: number }>(
    db,
    `insert into push_subscriptions (endpoint, p256dh, auth)
     values ($1, 'p256dh-key', 'auth-secret') returning id`,
    [endpoint],
  );
  return row.id;
}

async function insertNearby(
  db: PGliteInterface,
  pushId: number,
  values: { latitude?: number; longitude?: number; radius?: number } = {},
) {
  await db.query(
    `insert into nearby_open_subscriptions (push_subscription_id, latitude, longitude, radius_m)
     values ($1, $2, $3, $4)`,
    [
      pushId,
      values.latitude ?? 37.5666,
      values.longitude ?? 126.9784,
      values.radius ?? 1000,
    ],
  );
}

// 파일 안의 모든 테스트가 DB 하나를 쓰고 테스트마다 비운다(PGlite 초기화를 한 번만).
const db = useMigratedDb();

describe('알림 구독 테이블 제약', () => {
  it('같은 endpoint 의 브라우저 구독은 하나뿐이다(upsert 로 키 갱신)', async () => {
    const id = await insertPushSubscription(db());

    await expect(insertPushSubscription(db())).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'push_subscriptions_endpoint_key',
    });
    const upserted = await one<{ id: number; p256dh: string }>(
      db(),
      `insert into push_subscriptions (endpoint, p256dh, auth)
       values ('https://fcm.googleapis.com/fcm/send/abc', 'new-key', 'new-auth')
       on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth
       returning id, p256dh`,
    );
    expect(upserted).toEqual({ id, p256dh: 'new-key' });
  });

  it('(브라우저, 트럭) 트럭 구독은 하나뿐이다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const pushId = await insertPushSubscription(db());
    const subscribe = () =>
      db().query(
        `insert into truck_open_subscriptions (push_subscription_id, food_truck_id)
         values ($1, $2)`,
        [pushId, truckId],
      );

    await subscribe();
    await expect(subscribe()).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
  });

  it('주변 구독은 브라우저당 하나뿐이다', async () => {
    const pushId = await insertPushSubscription(db());
    await insertNearby(db(), pushId);

    await expect(insertNearby(db(), pushId)).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
    });
  });

  it.each([
    ['반경 100m', { radius: 100 }],
    ['반경 5000m', { radius: 5000 }],
    ['위도 ±90', { latitude: -90 }],
    ['경도 ±180', { longitude: 180 }],
  ])('주변 구독 경계값 %s 는 허용한다', async (_label, values) => {
    const pushId = await insertPushSubscription(db());
    await expect(insertNearby(db(), pushId, values)).resolves.toBeUndefined();
  });

  it.each([
    ['반경 99m', { radius: 99 }],
    ['반경 5001m', { radius: 5001 }],
    ['위도 91', { latitude: 91 }],
    ['위도 -91', { latitude: -91 }],
    ['경도 181', { longitude: 181 }],
  ])('주변 구독 %s 는 check 로 거부한다', async (_label, values) => {
    const pushId = await insertPushSubscription(db());
    await expect(insertNearby(db(), pushId, values)).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('트럭을 지우면 그 트럭 구독만 지워지고 브라우저 구독은 남는다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const { truckId: otherTruckId } = await insertTruck(db(), 'b');
    const pushId = await insertPushSubscription(db());
    await db().query(
      `insert into truck_open_subscriptions (push_subscription_id, food_truck_id)
       values ($1, $2), ($1, $3)`,
      [pushId, truckId, otherTruckId],
    );

    await db().query('delete from food_trucks where id = $1', [truckId]);

    expect(
      await one<{ food_truck_id: number }>(
        db(),
        'select food_truck_id from truck_open_subscriptions',
      ),
    ).toEqual({ food_truck_id: otherTruckId });
    expect(await count(db(), 'push_subscriptions')).toBe(1);
  });

  it('사용자를 지우면(회원탈퇴) 트럭과 그 트럭 구독까지 지워진다', async () => {
    const { userId, truckId } = await insertTruck(db(), 'a');
    const pushId = await insertPushSubscription(db());
    await db().query(
      `insert into truck_open_subscriptions (push_subscription_id, food_truck_id)
       values ($1, $2)`,
      [pushId, truckId],
    );
    await insertMenu(db(), truckId, { name: '타코', price: 5000 });
    const sessionId = await insertSession(db(), truckId, '2026-12-09');
    await insertSessionMenu(db(), sessionId, null, '타코', 5000);

    await db().query('delete from users where id = $1', [userId]);

    for (const table of [
      'food_trucks',
      'menus',
      'store_sessions',
      'session_menus',
      'truck_open_subscriptions',
    ]) {
      expect(await count(db(), table), table).toBe(0);
    }
    expect(await count(db(), 'push_subscriptions')).toBe(1);
  });

  it('브라우저 구독을 지우면 트럭·주변 구독이 함께 지워진다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const pushId = await insertPushSubscription(db());
    await db().query(
      `insert into truck_open_subscriptions (push_subscription_id, food_truck_id)
       values ($1, $2)`,
      [pushId, truckId],
    );
    await insertNearby(db(), pushId);

    await db().query('delete from push_subscriptions where id = $1', [pushId]);

    expect(await count(db(), 'truck_open_subscriptions')).toBe(0);
    expect(await count(db(), 'nearby_open_subscriptions')).toBe(0);
    expect(await count(db(), 'food_trucks')).toBe(1);
  });

  it('브라우저 구독을 고치면 updated_at 이 갱신된다', async () => {
    // 트리거는 update 에만 걸려 있으므로 insert 로 과거 시각을 넣어 둔다.
    const { id: pushId } = await one<{ id: number }>(
      db(),
      `insert into push_subscriptions (endpoint, p256dh, auth, created_at, updated_at)
       values ('https://fcm.googleapis.com/x', 'k', 'a',
               now() - interval '1 day', now() - interval '1 day')
       returning id`,
    );

    await db().query(
      `update push_subscriptions set p256dh = 'rotated' where id = $1`,
      [pushId],
    );

    const row = await one<{ refreshed: boolean; created_kept: boolean }>(
      db(),
      `select updated_at > now() - interval '1 hour' as refreshed,
              created_at < now() - interval '1 hour' as created_kept
         from push_subscriptions where id = $1`,
      [pushId],
    );
    expect(row).toEqual({ refreshed: true, created_kept: true });
  });
});

describe('food_trucks 제약', () => {
  const setDescription = async (truckId: number, value: string | null) =>
    db().query('update food_trucks set description = $1 where id = $2', [
      value,
      truckId,
    ]);

  it('소개글은 null·빈 문자열·200자(한글)를 허용한다', async () => {
    const { truckId } = await insertTruck(db(), 'a');

    expect(
      await one<{ description: string | null }>(
        db(),
        'select description from food_trucks where id = $1',
        [truckId],
      ),
    ).toEqual({ description: null });
    await setDescription(truckId, '');
    await setDescription(truckId, '가'.repeat(200));
    expect(
      await one<{ length: number }>(
        db(),
        'select char_length(description) as length from food_trucks where id = $1',
        [truckId],
      ),
    ).toEqual({ length: 200 });
  });

  it('소개글 201자는 check 로 거부한다', async () => {
    const { truckId } = await insertTruck(db(), 'a');

    await expect(
      setDescription(truckId, '가'.repeat(201)),
    ).rejects.toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'food_trucks_description_length_check',
    });
  });

  it('사장님 1명당 트럭 1대, share_slug 는 고유하다(서버가 제약 이름으로 구분)', async () => {
    const { userId } = await insertTruck(db(), 'a');
    const otherUserId = await insertUser(db(), 'user-b');
    const insertTruckRow = (ownerId: number, slug: string) =>
      db().query(
        `insert into food_trucks (owner_id, name, share_slug) values ($1, '트럭', $2)`,
        [ownerId, slug],
      );

    await expect(insertTruckRow(userId, 'slug-new')).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'food_trucks_owner_id_key',
    });
    await expect(insertTruckRow(otherUserId, 'slug-a')).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'food_trucks_share_slug_key',
    });
  });
});

describe('locations 제약', () => {
  const insertLocation = async (truckId: number) =>
    (
      await one<{ id: number }>(
        db(),
        `insert into locations (food_truck_id, name, address, latitude, longitude)
         values ($1, '행복아파트 정문', '행복아파트 정문 앞', 37.1234567, 127.1234567)
         returning id`,
        [truckId],
      )
    ).id;

  it('is_favorite 는 not null boolean, 기본값 false 다', async () => {
    expect(
      await one(
        db(),
        `select data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public' and table_name = 'locations'
            and column_name = 'is_favorite'`,
      ),
    ).toEqual({
      data_type: 'boolean',
      is_nullable: 'NO',
      column_default: 'false',
    });
  });

  it('값 없이 추가하면 false 이고, true·false 로 바꿀 수 있으며 null 은 거부한다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const id = await insertLocation(truckId);
    const isFavorite = async () =>
      (
        await one<{ is_favorite: boolean }>(
          db(),
          'select is_favorite from locations where id = $1',
          [id],
        )
      ).is_favorite;

    expect(await isFavorite()).toBe(false);
    await db().query('update locations set is_favorite = true where id = $1', [
      id,
    ]);
    expect(await isFavorite()).toBe(true);
    await db().query('update locations set is_favorite = false where id = $1', [
      id,
    ]);
    expect(await isFavorite()).toBe(false);
    await expect(
      db().query('update locations set is_favorite = null where id = $1', [id]),
    ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
  });
});

describe('그 밖의 주요 제약', () => {
  it('users: provider 는 kakao·google 만, (provider, provider_id) 는 고유하다', async () => {
    await insertUser(db(), 'k1');

    await expect(
      db().query(
        `insert into users (provider, provider_id, nickname) values ('naver', 'n1', 'x')`,
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(insertUser(db(), 'k1')).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
    });
  });

  it('users: refresh token 해시와 만료 시각은 함께 저장되거나 함께 비워진다', async () => {
    const userId = await insertUser(db(), 'k1');

    await expect(
      db().query(`update users set refresh_token_hash = 'h' where id = $1`, [
        userId,
      ]),
    ).rejects.toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'users_refresh_token_pair_check',
    });
    await db().query(
      `update users set refresh_token_hash = 'h', refresh_token_expires_at = now() where id = $1`,
      [userId],
    );
  });

  it('menus·session_menus: 가격은 0 이상', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const sessionId = await insertSession(db(), truckId, '2026-12-09');

    await expect(
      insertMenu(db(), truckId, { name: '무료', price: 0 }),
    ).resolves.toBeTypeOf('number');
    await expect(
      insertMenu(db(), truckId, { name: '음수', price: -1 }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      insertSessionMenu(db(), sessionId, null, '음수', -1),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });

  it('store_sessions: 상태 값, 트럭·날짜 고유, 좌표 쌍', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const sessionId = await insertSession(db(), truckId, '2026-12-09');

    await expect(
      db().query(`update store_sessions set status = 'paused' where id = $1`, [
        sessionId,
      ]),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      insertSession(db(), truckId, '2026-12-09'),
    ).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'store_sessions_food_truck_id_session_date_key',
    });
    await expect(
      db().query(`update store_sessions set latitude = 37.5 where id = $1`, [
        sessionId,
      ]),
    ).rejects.toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'store_sessions_coordinates_pair_check',
    });
  });

  it('메뉴를 지워도 세션 스냅샷은 남고 menu_id 만 비워진다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const menuId = await insertMenu(db(), truckId, {
      name: '타코',
      price: 5000,
    });
    const sessionId = await insertSession(db(), truckId, '2026-12-09');
    await insertSessionMenu(db(), sessionId, menuId, '타코', 5000);

    await db().query('delete from menus where id = $1', [menuId]);

    expect(
      await one(db(), 'select menu_id, name, price from session_menus'),
    ).toEqual({ menu_id: null, name: '타코', price: 5000 });
  });
});
