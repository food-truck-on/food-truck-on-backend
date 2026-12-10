// 20261214000000_reconcile_legacy_tables.sql 테스트.
// 운영 Supabase 에 있던 예전(TypeORM) 테이블(users·food_trucks·session_menus 와 그 부모 daily_sessions·menu_items)을
// 운영 점검 결과의 컬럼·제약 이름 그대로 먼저 만든 뒤, 마이그레이션 전체를 파일명 순으로 적용한다(운영이 밟은 경로).
// 20261207~20261213 이 이 상태 위에서 오류 없이 적용되는지, 20261214 가 서버가 쓰는 구조로 보정하는지 확인한다.
// 새 DB(fresh)에서는 20261214 가 아무것도 바꾸지 않는지도 확인한다.
import type { PGlite, PGliteInterface } from '@electric-sql/pglite';
import {
  applyMigrations,
  asRole,
  createSupabaseDb,
  insertMenu,
  insertSession,
  listMigrationFiles,
  one,
  rows,
} from './pglite-harness.js';

const RECONCILE = '20261214000000_reconcile_legacy_tables.sql';
const BEFORE_RECONCILE = listMigrationFiles().filter(
  (name) => name < RECONCILE,
);
const HOOK_TIMEOUT_MS = 60_000;

// 운영 점검 결과의 예전 구조. enum 라벨은 운영에서 확인하지 못했지만 서버가 kakao·google 로 로그인 중이다.
// daily_sessions·menu_items 는 구조를 모르므로 session_menus 의 FK 대상이 될 최소 형태만 만든다.
const LEGACY_TABLES_SQL = `
  create type users_provider_enum as enum ('kakao', 'google');

  create table users (
    id serial not null,
    provider users_provider_enum not null,
    provider_id character varying not null,
    nickname character varying not null,
    access_token character varying,
    refresh_token_hash character varying,
    refresh_token_expires_at timestamp,
    deleted_at timestamp,
    created_at timestamp not null default now(),
    updated_at timestamp not null default now(),
    constraint "UQ_6425135effde2ab8322f8464932" unique (provider_id),
    constraint "PK_a3ffb1c0c8416b9fc6f907b7433" primary key (id)
  );

  create table food_trucks (
    id serial not null,
    owner_id integer not null,
    name character varying not null,
    share_url character varying not null,
    created_at timestamp not null default now(),
    updated_at timestamp not null default now(),
    constraint "UQ_b96226fb01abdf629390bc5d462" unique (share_url),
    constraint "PK_22c8f6448fc88bbb4fb02f5dd90" primary key (id),
    constraint "FK_097e51f1d187e4f37239f179308" foreign key (owner_id)
      references users (id) on delete cascade
  );

  create table daily_sessions (
    id serial not null,
    constraint "PK_legacy_daily_sessions" primary key (id)
  );

  create table menu_items (
    id serial not null,
    constraint "PK_legacy_menu_items" primary key (id)
  );

  create table session_menus (
    id serial not null,
    session_id integer not null,
    menu_item_id integer not null,
    name character varying not null,
    price integer not null,
    is_sold_out boolean not null default false,
    constraint "PK_b2d9196335e4126715903ad7374" primary key (id),
    constraint "FK_84c5619915f885f71776a3567f6" foreign key (session_id)
      references daily_sessions (id) on delete cascade,
    constraint "FK_922c01683b724c70ffc58699795" foreign key (menu_item_id)
      references menu_items (id) on delete cascade
  );
`;

// 사용자 4명(4번은 트럭 없음). 2번은 해시만 있고 만료 시각이 없다(새 pair check 를 어기는 예전 행).
const LEGACY_ROWS_SQL = `
  insert into users (provider, provider_id, nickname, refresh_token_hash)
  values ('kakao', 'k-1', '사장1', null),
         ('kakao', 'k-2', '사장2', 'hash-without-expiry'),
         ('google', 'g-3', '사장3', null),
         ('google', 'g-4', '사장4', null);

  insert into food_trucks (owner_id, name, share_url)
  values (1, '트럭1', 'https://old.example.com/t/1'),
         (2, '트럭2', 'https://old.example.com/t/2'),
         (3, '트럭3', 'https://old.example.com/t/3');

  insert into daily_sessions default values;
  insert into daily_sessions default values;
  insert into menu_items default values;
  insert into menu_items default values;

  insert into session_menus (session_id, menu_item_id, name, price, is_sold_out)
  values (1, 1, '예전 타코', 5000, false),
         (1, 2, '예전 나초', 3000, true),
         (2, 1, '예전 타코', 5500, false);
`;

const LEGACY_SNAPSHOTS = [
  {
    id: 1,
    session_id: 1,
    menu_item_id: 1,
    name: '예전 타코',
    price: 5000,
    is_sold_out: false,
  },
  {
    id: 2,
    session_id: 1,
    menu_item_id: 2,
    name: '예전 나초',
    price: 3000,
    is_sold_out: true,
  },
  {
    id: 3,
    session_id: 2,
    menu_item_id: 1,
    name: '예전 타코',
    price: 5500,
    is_sold_out: false,
  },
];

async function createLegacyDb(extraSql = ''): Promise<PGlite> {
  const db = await createSupabaseDb();
  await db.exec(LEGACY_TABLES_SQL + LEGACY_ROWS_SQL + extraSql);
  return db;
}

/** 이 마이그레이션이 바꿀 수 있는 구조(컬럼·제약·인덱스·테이블·시퀀스)를 비교 가능한 값으로 모은다. */
async function structureSnapshot(db: PGliteInterface) {
  return {
    columns: await rows(
      db,
      `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public'
        order by table_name, ordinal_position`,
    ),
    constraints: await rows(
      db,
      `select conrelid::regclass::text as table_name, conname,
              pg_get_constraintdef(oid) as def, convalidated
         from pg_constraint
        where connamespace = 'public'::regnamespace
        order by 1, 2`,
    ),
    indexes: await rows(
      db,
      `select tablename, indexname, indexdef
         from pg_indexes
        where schemaname = 'public'
        order by 1, 2`,
    ),
    relations: await rows(
      db,
      `select relname, relkind, relrowsecurity
         from pg_class
        where relnamespace = 'public'::regnamespace and relkind in ('r', 'S')
        order by 1`,
    ),
  };
}

describe('예전(TypeORM) 테이블 위에 마이그레이션 적용', () => {
  let template: PGlite | undefined;
  let current: PGliteInterface | undefined;

  beforeAll(async () => {
    template = await createLegacyDb();
    // 운영이 밟은 경로: 20261207~20261213 이 예전 테이블 위에 먼저 적용된 뒤 20261214 가 적용된다.
    await applyMigrations(template, BEFORE_RECONCILE);
    await applyMigrations(template, [RECONCILE]);
  }, HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    if (!template) throw new Error('원본 DB 가 준비되지 않았습니다.');
    current = await template.clone();
  }, HOOK_TIMEOUT_MS);

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  afterAll(async () => {
    await template?.close();
    template = undefined;
  });

  const db = () => {
    if (!current) throw new Error('테스트 안에서만 DB 를 쓸 수 있습니다.');
    return current;
  };

  describe('food_trucks', () => {
    it('기존 트럭의 share_slug 를 소문자+숫자 10자로 서로 다르게 채우고 share_url 은 보존한다', async () => {
      const trucks = await rows<{
        id: number;
        share_slug: string;
        share_url: string;
      }>(db(), 'select id, share_slug, share_url from food_trucks order by id');

      expect(trucks.map((t) => t.id)).toEqual([1, 2, 3]);
      for (const truck of trucks) {
        expect(truck.share_slug).toMatch(/^[a-z0-9]{10}$/);
        expect(truck.share_url).toBe(`https://old.example.com/t/${truck.id}`);
      }
      expect(new Set(trucks.map((t) => t.share_slug)).size).toBe(3);
      expect(
        await one(
          db(),
          `select is_nullable from information_schema.columns
            where table_name = 'food_trucks' and column_name = 'share_slug'`,
        ),
      ).toEqual({ is_nullable: 'NO' });
    });

    it('share_url 없이 서버처럼 트럭을 넣을 수 있다', async () => {
      const truck = await one<{ id: number; share_url: string | null }>(
        db(),
        `insert into food_trucks (owner_id, name, share_slug, description)
         values (4, '새 트럭', 'abcde12345', '소개') returning id, share_url`,
      );

      expect(truck).toEqual({ id: 4, share_url: null });
    });

    it('서버가 구분하는 제약 이름으로 사장님 중복·slug 중복을 거절한다', async () => {
      const [{ share_slug: takenSlug }] = await rows<{ share_slug: string }>(
        db(),
        'select share_slug from food_trucks where id = 1',
      );

      await expect(
        db().query(
          `insert into food_trucks (owner_id, name, share_slug)
           values (1, '두 번째 트럭', 'zzzzz00000')`,
        ),
      ).rejects.toMatchObject({
        code: '23505',
        constraint: 'food_trucks_owner_id_key',
        message: expect.stringContaining('food_trucks_owner_id_key'),
      });
      await expect(
        db().query(
          `insert into food_trucks (owner_id, name, share_slug)
           values (4, '새 트럭', $1)`,
          [takenSlug],
        ),
      ).rejects.toMatchObject({
        code: '23505',
        constraint: 'food_trucks_share_slug_key',
        message: expect.stringContaining('food_trucks_share_slug_key'),
      });
    });

    it('예전 PK·FK 는 그대로 두고 보정 제약을 더한다', async () => {
      expect(
        await rows(
          db(),
          `select conname from pg_constraint
            where conrelid = 'public.food_trucks'::regclass and contype in ('p', 'f', 'u')
            order by conname`,
        ),
      ).toEqual([
        { conname: 'FK_097e51f1d187e4f37239f179308' },
        { conname: 'PK_22c8f6448fc88bbb4fb02f5dd90' },
        { conname: 'UQ_b96226fb01abdf629390bc5d462' },
        { conname: 'food_trucks_owner_id_key' },
        { conname: 'food_trucks_share_slug_key' },
      ]);
    });
  });

  describe('session_menus', () => {
    it('예전 테이블은 legacy_session_menus 로 행·시퀀스·인덱스를 보존하고 RLS 를 켠다', async () => {
      expect(
        await rows(
          db(),
          `select id, session_id, menu_item_id, name, price, is_sold_out
             from legacy_session_menus order by id`,
        ),
      ).toEqual(LEGACY_SNAPSHOTS);
      expect(
        await one(
          db(),
          `select column_default from information_schema.columns
            where table_name = 'legacy_session_menus' and column_name = 'id'`,
        ),
      ).toEqual({
        column_default: "nextval('legacy_session_menus_id_seq'::regclass)",
      });
      expect(
        await rows(
          db(),
          `select tablename, indexname from pg_indexes
            where tablename in ('legacy_session_menus', 'session_menus')
            order by 1, 2`,
        ),
      ).toEqual([
        {
          tablename: 'legacy_session_menus',
          indexname: 'PK_b2d9196335e4126715903ad7374',
        },
        {
          tablename: 'legacy_session_menus',
          indexname: 'legacy_session_menus_session_id_idx',
        },
        { tablename: 'session_menus', indexname: 'session_menus_pkey' },
        {
          tablename: 'session_menus',
          indexname: 'session_menus_session_id_idx',
        },
      ]);
      expect(
        await rows(
          db(),
          `select relname, relrowsecurity from pg_class
            where relname in ('legacy_session_menus', 'session_menus') order by 1`,
        ),
      ).toEqual([
        { relname: 'legacy_session_menus', relrowsecurity: true },
        { relname: 'session_menus', relrowsecurity: true },
      ]);
      // 예전 행은 anon 으로 읽을 수 없다(RLS, 정책 없음).
      expect(
        await asRole(db(), 'anon', () =>
          rows(db(), 'select id from legacy_session_menus'),
        ),
      ).toEqual([]);
    });

    it('새 session_menus 는 20261208 과 같은 구조로 비어 있다', async () => {
      expect(
        await rows(
          db(),
          `select column_name, data_type, is_nullable
             from information_schema.columns
            where table_name = 'session_menus'
            order by ordinal_position`,
        ),
      ).toEqual([
        { column_name: 'id', data_type: 'bigint', is_nullable: 'NO' },
        { column_name: 'session_id', data_type: 'bigint', is_nullable: 'NO' },
        { column_name: 'menu_id', data_type: 'bigint', is_nullable: 'YES' },
        { column_name: 'name', data_type: 'text', is_nullable: 'NO' },
        { column_name: 'price', data_type: 'integer', is_nullable: 'NO' },
        {
          column_name: 'created_at',
          data_type: 'timestamp with time zone',
          is_nullable: 'NO',
        },
      ]);
      expect(
        await rows(
          db(),
          `select confrelid::regclass::text as parent
             from pg_constraint
            where conrelid = 'public.session_menus'::regclass and contype = 'f'
            order by 1`,
        ),
      ).toEqual([{ parent: 'menus' }, { parent: 'store_sessions' }]);
      expect(await rows(db(), 'select id from session_menus')).toEqual([]);
    });

    it('open_store_session 이 예전 트럭의 메뉴를 새 session_menus 에 스냅샷한다', async () => {
      const taco = await insertMenu(db(), 1, { name: '타코', price: 5000 });
      const nacho = await insertMenu(db(), 1, { name: '나초', price: 3000 });
      const sessionId = await insertSession(db(), 1, '2026-12-14');

      const opened = await one<{ id: number; status: string }>(
        db(),
        'select id, status from open_store_session($1, now())',
        [sessionId],
      );

      expect(opened).toEqual({ id: sessionId, status: 'open' });
      expect(
        await rows(
          db(),
          `select session_id, menu_id, name, price from session_menus order by id`,
        ),
      ).toEqual([
        { session_id: sessionId, menu_id: taco, name: '타코', price: 5000 },
        { session_id: sessionId, menu_id: nacho, name: '나초', price: 3000 },
      ]);
      // 예전 행은 건드리지 않는다.
      expect(
        await rows(db(), 'select id from legacy_session_menus order by id'),
      ).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    });
  });

  describe('users', () => {
    it('unique (provider, provider_id) 와 pair check(not valid)를 더한다', async () => {
      expect(
        await rows(
          db(),
          `select conname, pg_get_constraintdef(oid) as def, convalidated
             from pg_constraint
            where conrelid = 'public.users'::regclass
              and conname in ('users_provider_provider_id_key', 'users_refresh_token_pair_check')
            order by conname`,
        ),
      ).toEqual([
        {
          conname: 'users_provider_provider_id_key',
          def: 'UNIQUE (provider, provider_id)',
          convalidated: true,
        },
        {
          conname: 'users_refresh_token_pair_check',
          def: 'CHECK (((refresh_token_hash IS NULL) = (refresh_token_expires_at IS NULL))) NOT VALID',
          convalidated: false,
        },
      ]);
    });

    it('서버의 upsert(on conflict (provider, provider_id))가 동작한다', async () => {
      const upserted = await one<{ id: number; nickname: string }>(
        db(),
        `insert into users (provider, provider_id, nickname)
         values ('kakao', 'k-1', '바뀐 이름')
         on conflict (provider, provider_id) do update set nickname = excluded.nickname
         returning id, nickname`,
      );

      expect(upserted).toEqual({ id: 1, nickname: '바뀐 이름' });
    });

    it('새로 쓰는 행은 pair check 로 검사하고 예전 행은 그대로 둔다', async () => {
      await expect(
        db().query(
          `insert into users (provider, provider_id, nickname, refresh_token_hash)
           values ('kakao', 'k-5', '사장5', 'hash')`,
        ),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'users_refresh_token_pair_check',
      });
      expect(
        await one(db(), 'select refresh_token_hash from users where id = 2'),
      ).toEqual({ refresh_token_hash: 'hash-without-expiry' });
    });
  });

  it('20261214 를 두 번 더 적용해도 오류가 없고 구조·데이터가 그대로다', async () => {
    const before = await structureSnapshot(db());
    const slugsBefore = await rows(
      db(),
      'select id, share_slug from food_trucks order by id',
    );

    await applyMigrations(db(), [RECONCILE]);
    await applyMigrations(db(), [RECONCILE]);

    expect(await structureSnapshot(db())).toEqual(before);
    expect(
      await rows(db(), 'select id, share_slug from food_trucks order by id'),
    ).toEqual(slugsBefore);
    expect(
      await rows(db(), 'select id from legacy_session_menus order by id'),
    ).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  it('전체 마이그레이션을 다시 적용해도 오류가 없고 구조가 그대로다', async () => {
    const before = await structureSnapshot(db());

    await applyMigrations(db());

    expect(await structureSnapshot(db())).toEqual(before);
  });
});

describe('예전 데이터에 같은 사장님의 트럭이 여러 대면', () => {
  it(
    '20261214 가 중복 owner_id 를 알리며 멈추고 아무것도 바꾸지 않는다',
    async () => {
      const db = await createLegacyDb(`
      insert into food_trucks (owner_id, name, share_url)
      values (1, '트럭1-2', 'https://old.example.com/t/1-2'),
             (3, '트럭3-2', 'https://old.example.com/t/3-2');
    `);
      try {
        await applyMigrations(db, BEFORE_RECONCILE);
        const before = await structureSnapshot(db);

        const error: unknown = await applyMigrations(db, [RECONCILE]).then(
          () => undefined,
          (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(RECONCILE);
        expect((error as Error).cause).toMatchObject({
          code: 'P0001',
          message: expect.stringContaining('중복 owner_id: 1, 3') as unknown,
        });
        expect(await structureSnapshot(db)).toEqual(before);
      } finally {
        await db.close();
      }
    },
    HOOK_TIMEOUT_MS,
  );
});

describe('새 DB(fresh)에서는', () => {
  it(
    '20261214 가 아무것도 바꾸지 않는다',
    async () => {
      const db = await createSupabaseDb();
      try {
        await applyMigrations(db, BEFORE_RECONCILE);
        const before = await structureSnapshot(db);

        await applyMigrations(db, [RECONCILE]);

        expect(await structureSnapshot(db)).toEqual(before);
      } finally {
        await db.close();
      }
    },
    HOOK_TIMEOUT_MS,
  );
});
