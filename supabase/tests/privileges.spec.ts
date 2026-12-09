// 권한 테스트: RPC 실행 권한(service_role 만)과 테이블 RLS.
// 하니스가 Supabase 기본값처럼 anon·authenticated 에도 새 함수·테이블 권한을 기본으로 주므로,
// 마이그레이션의 revoke 와 RLS 가 실제로 막는지 확인한다.
import {
  asRole,
  insertMenu,
  insertSession,
  insertTruck,
  one,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

const RPC_CALLS = [
  ['open_store_session', 'select * from open_store_session($1, now())'],
  ['import_yesterday_menus', 'select * from import_yesterday_menus($1)'],
  // 인자는 보관 일수로 쓰인다(세션 id 를 그대로 넘겨도 1 이상이라 유효하다).
  ['purge_stale_subscriptions', 'select * from purge_stale_subscriptions($1)'],
  // 인자는 한 번에 잡을 수(1~1000)로 쓰인다(세션 id 1 은 유효하다). 큐가 비어 있어 빈 결과다.
  ['claim_push_deliveries', 'select * from claim_push_deliveries($1, 120)'],
] as const;

// 파일 안의 모든 테스트가 DB 하나를 쓰고 테스트마다 비운다(PGlite 초기화를 한 번만).
const db = useMigratedDb();

describe('RPC 실행 권한', () => {
  describe.each(RPC_CALLS)('%s', (fn, sql) => {
    it.each(['anon', 'authenticated'] as const)(
      '%s 역할은 실행할 수 없다(permission denied)',
      async (role) => {
        const { truckId } = await insertTruck(db(), 'a');
        await insertMenu(db(), truckId, { name: '타코', price: 5000 });
        const sessionId = await insertSession(db(), truckId, '2026-12-09');

        await expect(
          asRole(db(), role, () => db().query(sql, [sessionId])),
        ).rejects.toMatchObject({
          code: '42501',
          message: `permission denied for function ${fn}`,
        });
        // 실행되지 않았으므로 세션은 그대로다.
        expect(
          (
            await one<{ status: string }>(
              db(),
              'select status from store_sessions where id = $1',
              [sessionId],
            )
          ).status,
        ).toBe('preparing');
      },
    );

    it('service_role 은 실행할 수 있다', async () => {
      const { truckId } = await insertTruck(db(), 'a');
      await insertMenu(db(), truckId, { name: '타코', price: 5000 });
      const sessionId = await insertSession(db(), truckId, '2026-12-09');

      const result = await asRole(db(), 'service_role', () =>
        db().query(sql, [sessionId]),
      );
      // 결과 내용은 RPC 별 spec 이 검증한다. 여기서는 권한 오류 없이 결과 행 배열을 받는지만 본다.
      expect(Array.isArray(result.rows)).toBe(true);
    });
  });

  it('anon·authenticated·PUBLIC 의 실행 권한은 없고 service_role 만 있다', async () => {
    const privileges = await rows<{
      role: string;
      open: boolean;
      import: boolean;
      purge: boolean;
      claim: boolean;
    }>(
      db(),
      `select r.role,
              has_function_privilege(r.role, 'public.open_store_session(bigint, timestamptz)', 'execute') as open,
              has_function_privilege(r.role, 'public.import_yesterday_menus(bigint)', 'execute') as import,
              has_function_privilege(r.role, 'public.purge_stale_subscriptions(integer)', 'execute') as purge,
              has_function_privilege(r.role, 'public.claim_push_deliveries(integer, integer)', 'execute') as claim
         from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
        order by r.role`,
    );
    expect(privileges).toEqual([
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

    // 'public' 은 PUBLIC 가상 역할(모든 역할에 주는 기본 권한)이다.
    expect(
      await one<{
        open: boolean;
        import: boolean;
        purge: boolean;
        claim: boolean;
      }>(
        db(),
        `select has_function_privilege('public', 'public.open_store_session(bigint, timestamptz)', 'execute') as open,
                has_function_privilege('public', 'public.import_yesterday_menus(bigint)', 'execute') as import,
                has_function_privilege('public', 'public.purge_stale_subscriptions(integer)', 'execute') as purge,
                has_function_privilege('public', 'public.claim_push_deliveries(integer, integer)', 'execute') as claim`,
      ),
    ).toEqual({ open: false, import: false, purge: false, claim: false });
  });
});

describe('테이블 RLS', () => {
  it('public 스키마의 모든 테이블에 RLS 가 켜져 있다', async () => {
    const tables = await rows<{ relname: string; relrowsecurity: boolean }>(
      db(),
      `select c.relname, c.relrowsecurity
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
        order by c.relname`,
    );
    expect(tables.map((t) => t.relname)).toEqual([
      'food_trucks',
      'locations',
      'menus',
      'nearby_open_subscriptions',
      'push_deliveries',
      'push_subscriptions',
      'session_menus',
      'store_sessions',
      'truck_open_subscriptions',
      'users',
    ]);
    expect(tables.filter((t) => !t.relrowsecurity)).toEqual([]);
    // 정책을 두지 않는다(anon·authenticated 는 아무 행도 읽고 쓸 수 없다).
    expect(
      await rows(db(), `select * from pg_policies where schemaname = 'public'`),
    ).toEqual([]);
  });

  it.each(['anon', 'authenticated'] as const)(
    '%s 역할은 행을 읽을 수 없고 쓸 수 없다',
    async (role) => {
      await insertTruck(db(), 'a');

      await asRole(db(), role, async () => {
        expect(await rows(db(), 'select * from users')).toEqual([]);
        expect(await rows(db(), 'select * from food_trucks')).toEqual([]);
        await expect(
          db().query(
            `insert into push_subscriptions (endpoint, p256dh, auth)
             values ('https://fcm.googleapis.com/x', 'k', 'a')`,
          ),
        ).rejects.toMatchObject({
          code: '42501',
          message: expect.stringContaining('row-level security'),
        });
      });
    },
  );

  it('service_role 은 RLS 를 우회해 읽고 쓸 수 있다', async () => {
    await insertTruck(db(), 'a');

    await asRole(db(), 'service_role', async () => {
      expect(await rows(db(), 'select id from users')).toHaveLength(1);
      await db().query(
        `insert into push_subscriptions (endpoint, p256dh, auth)
         values ('https://fcm.googleapis.com/x', 'k', 'a')`,
      );
    });
  });
});
