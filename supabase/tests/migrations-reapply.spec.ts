// 마이그레이션 재적용 멱등 테스트.
// 사용자가 SQL 편집기에서 같은 파일을 다시 실행해도 오류가 없고, 제약·트리거·인덱스·정책·권한이
// 중복되거나 바뀌지 않으며, 들어 있던 데이터도 그대로인지 확인한다.
// 지금 있는 마이그레이션은 모두 재적용이 가능하므로 제외하는 파일은 없다.
// (재적용이 원래 불가능한 마이그레이션을 추가하게 되면 NOT_REAPPLICABLE 에 넣고 이유를 주석으로 남긴다.)
import type { PGliteInterface } from '@electric-sql/pglite';
import {
  applyMigrations,
  insertMenu,
  insertSession,
  insertSessionMenu,
  insertTruck,
  listMigrationFiles,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

const NOT_REAPPLICABLE: string[] = [];

const REAPPLICABLE = listMigrationFiles().filter(
  (name) => !NOT_REAPPLICABLE.includes(name),
);

/** public 스키마의 구조(스키마 객체 정의와 권한)를 비교 가능한 값으로 모은다. */
async function schemaSnapshot(db: PGliteInterface) {
  const [columns, constraints, triggers, indexes, policies, functions, tables] =
    await Promise.all([
      rows(
        db,
        `select table_name, column_name, data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public'
          order by table_name, ordinal_position`,
      ),
      rows(
        db,
        `select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as def
           from pg_constraint
          where connamespace = 'public'::regnamespace
          order by 1, 2, 3`,
      ),
      rows(
        db,
        `select tgrelid::regclass::text as table_name, tgname, pg_get_triggerdef(oid) as def
           from pg_trigger
          where not tgisinternal
          order by 1, 2`,
      ),
      rows(
        db,
        `select tablename, indexname, indexdef
           from pg_indexes
          where schemaname = 'public'
          order by 1, 2`,
      ),
      rows(
        db,
        `select tablename, policyname from pg_policies where schemaname = 'public' order by 1, 2`,
      ),
      rows(
        db,
        `select p.oid::regprocedure::text as signature,
                md5(pg_get_functiondef(p.oid)) as def_hash,
                coalesce(p.proacl::text, '') as acl
           from pg_proc p
          where p.pronamespace = 'public'::regnamespace
          order by 1`,
      ),
      rows(
        db,
        `select c.relname, c.relrowsecurity, coalesce(c.relacl::text, '') as acl
           from pg_class c
          where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          order by 1`,
      ),
    ]);
  return {
    columns,
    constraints,
    triggers,
    indexes,
    policies,
    functions,
    tables,
  };
}

async function seedSomeData(db: PGliteInterface) {
  const { truckId } = await insertTruck(db, 'a');
  await db.query(
    `update food_trucks set description = '소개글' where id = $1`,
    [truckId],
  );
  const menuId = await insertMenu(db, truckId, { name: '타코', price: 5000 });
  const sessionId = await insertSession(db, truckId, '2026-12-09', 'closed');
  await insertSessionMenu(db, sessionId, menuId, '타코', 5000);
  const push = await db.query<{ id: number }>(
    `insert into push_subscriptions (endpoint, p256dh, auth)
     values ('https://fcm.googleapis.com/fcm/send/a', 'p256dh', 'auth') returning id`,
  );
  await db.query(
    `insert into push_deliveries (push_subscription_id, payload, attempts)
     values ($1, '{"type":"truck_opened"}', 1)`,
    [push.rows[0].id],
  );
}

async function dataSnapshot(db: PGliteInterface) {
  return {
    users: await rows(db, 'select id, provider_id from users order by id'),
    trucks: await rows(
      db,
      'select id, name, share_slug, description from food_trucks order by id',
    ),
    menus: await rows(db, 'select id, name, price from menus order by id'),
    sessions: await rows(
      db,
      'select id, status from store_sessions order by id',
    ),
    snapshots: await rows(
      db,
      'select id, menu_id, name from session_menus order by id',
    ),
    deliveries: await rows(
      db,
      'select id, push_subscription_id, payload, attempts from push_deliveries order by id',
    ),
  };
}

describe('마이그레이션 재적용', () => {
  // 스키마를 다시 적용하므로 테스트마다 복제한 독립 DB 를 쓴다.
  const db = useMigratedDb('clone');

  it('전체를 두 번 더 적용해도 오류가 없고 스키마·권한·데이터가 그대로다', async () => {
    await seedSomeData(db());
    const schemaBefore = await schemaSnapshot(db());
    const dataBefore = await dataSnapshot(db());

    await applyMigrations(db(), REAPPLICABLE);
    await applyMigrations(db(), REAPPLICABLE);

    expect(await schemaSnapshot(db())).toEqual(schemaBefore);
    expect(await dataSnapshot(db())).toEqual(dataBefore);
  });

  it.each(REAPPLICABLE)('%s 하나만 다시 적용해도 그대로다', async (name) => {
    await seedSomeData(db());
    const schemaBefore = await schemaSnapshot(db());

    await applyMigrations(db(), [name]);

    expect(await schemaSnapshot(db())).toEqual(schemaBefore);
  });

  it('재적용 뒤에도 RPC 가 service_role 전용으로 남는다', async () => {
    await applyMigrations(db(), REAPPLICABLE);

    expect(
      await rows(
        db(),
        `select r.role,
                has_function_privilege(r.role, 'public.open_store_session(bigint, timestamptz)', 'execute') as open,
                has_function_privilege(r.role, 'public.import_yesterday_menus(bigint)', 'execute') as import,
                has_function_privilege(r.role, 'public.purge_stale_subscriptions(integer)', 'execute') as purge,
                has_function_privilege(r.role, 'public.claim_push_deliveries(integer, integer)', 'execute') as claim
           from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
          order by r.role`,
      ),
    ).toEqual([
      { role: 'anon', open: false, import: false, purge: false, claim: false },
      {
        role: 'authenticated',
        open: false,
        import: false,
        purge: false,
        claim: false,
      },
      {
        role: 'service_role',
        open: true,
        import: true,
        purge: true,
        claim: true,
      },
    ]);
  });
});
