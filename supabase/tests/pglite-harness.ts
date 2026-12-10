// DB 함수·제약 자동 테스트 하니스 (PGlite: WASM 으로 띄우는 메모리 PostgreSQL)
//
// 실행
//   npm test                                   (단위 테스트와 함께 실행된다. vitest include `**/*.spec.ts`)
//   npx vitest run supabase/tests              (이 폴더만)
//   실제 Supabase 에는 접속하지 않는다. 네트워크·.env 가 필요 없다.
//
// 하는 일
//   1. 새 PGlite 인스턴스를 만들고 Supabase 의 기본 역할·권한을 최소한으로 흉내 낸다(SUPABASE_ROLES_SQL).
//      - anon · authenticated · service_role(BYPASSRLS) 역할
//      - public 스키마에 새로 만드는 테이블·시퀀스·함수의 권한을 세 역할에 기본으로 준다(Supabase 프로젝트 기본값).
//        그래서 마이그레이션의 `revoke ... from anon, authenticated` 가 실제로 의미가 있는지 확인할 수 있다.
//      - 마이그레이션이 auth 스키마·함수를 쓰지 않으므로 auth 스텁은 두지 않는다. 쓰게 되면 여기에 최소 스텁을 더한다.
//   2. supabase/migrations/*.sql 을 파일명 순으로 적용한다.
//   3. useMigratedDb(): describe 마다 마이그레이션을 한 번만 적용한 DB 를 만들고(약 2초), 테스트 사이를 정리한다.
//      - 'truncate'(기본): 테스트 전에 public 테이블을 비우고 id 를 1 부터 다시 시작한다(수 ms).
//        데이터만 바꾸는 테스트용. 테스트에서 역할·스키마를 만들었다면 그 테스트가 직접 지운다.
//      - 'clone': 테스트마다 원본을 복제해 완전히 독립된 DB 를 준다(약 0.2~0.4초).
//        스키마를 다시 적용하는 테스트(마이그레이션 재적용)용.
//
// 범위
//   마이그레이션이 만든 DB 함수(RPC)·제약·권한·재적용 멱등. 서버(NestJS) 코드는 여기서 테스트하지 않는다.
//   새 마이그레이션을 추가하면 이 폴더에 `<주제>.spec.ts` 로 테스트를 더한다.
//
// 한계
//   PGlite 는 단일 연결이라 동시 실행(잠금 경쟁·교착)은 재현하지 못한다.
import { PGlite, type PGliteInterface } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = fileURLToPath(
  new URL('../migrations/', import.meta.url),
);

// 원본 DB 초기화(WASM 로드 + 마이그레이션)는 다른 테스트와 함께 돌 때 느려질 수 있어 여유 있게 둔다.
const HOOK_TIMEOUT_MS = 60_000;

const SUPABASE_ROLES_SQL = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public
    grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public
    grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public
    grant execute on functions to anon, authenticated, service_role;
`;

/** supabase/migrations 의 .sql 파일 이름(파일명 순). */
export function listMigrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

export function readMigration(name: string): string {
  return readFileSync(join(MIGRATIONS_DIR, name), 'utf8');
}

export async function applyMigrations(
  db: PGliteInterface,
  files: string[] = listMigrationFiles(),
): Promise<void> {
  for (const name of files) {
    try {
      await db.exec(readMigration(name));
    } catch (error) {
      throw new Error(`마이그레이션 적용 실패: ${name}`, { cause: error });
    }
  }
}

/**
 * Supabase 기본 역할·권한만 갖춘(마이그레이션 전) 새 DB. 다 쓰면 close() 한다.
 * 마이그레이션 앞에 다른 SQL(예: 운영의 예전 테이블)을 먼저 실행해야 하는 테스트가 쓴다.
 */
export async function createSupabaseDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_ROLES_SQL);
  return db;
}

/** 역할을 만들고 모든 마이그레이션을 적용한 새 DB. 다 쓰면 close() 한다. */
export async function createMigratedDb(): Promise<PGlite> {
  const db = await createSupabaseDb();
  await applyMigrations(db);
  return db;
}

// public 스키마의 모든 테이블을 비우고 identity 를 처음부터 다시 시작한다. 역할도 원래대로 돌린다.
const TRUNCATE_PUBLIC_SQL = `
  reset role;
  do $$
  declare
    v_tables text;
  begin
    select string_agg(format('%I.%I', schemaname, tablename), ', ')
      into v_tables
      from pg_tables
     where schemaname = 'public';
    if v_tables is not null then
      execute 'truncate ' || v_tables || ' restart identity cascade';
    end if;
  end
  $$;
`;

export type DbIsolation = 'truncate' | 'clone';

/**
 * 테스트마다 마이그레이션이 적용된 깨끗한 DB 를 준다(위 설명의 'truncate' · 'clone').
 * describe 블록(또는 파일 최상위)에서 부르고, 테스트 안에서 반환된 함수로 DB 를 꺼낸다.
 */
export function useMigratedDb(
  isolation: DbIsolation = 'truncate',
): () => PGliteInterface {
  let template: PGlite | undefined;
  let current: PGliteInterface | undefined;

  beforeAll(async () => {
    template = await createMigratedDb();
  }, HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    if (!template) throw new Error('원본 DB 가 준비되지 않았습니다.');
    if (isolation === 'clone') {
      current = await template.clone();
    } else {
      await template.exec(TRUNCATE_PUBLIC_SQL);
      current = template;
    }
  }, HOOK_TIMEOUT_MS);

  afterEach(async () => {
    if (current && current !== template) await current.close();
    current = undefined;
  });

  afterAll(async () => {
    await template?.close();
    template = undefined;
  });

  return () => {
    if (!current) throw new Error('테스트 안에서만 DB 를 쓸 수 있습니다.');
    return current;
  };
}

/** 쿼리 결과 행만 꺼낸다. */
export async function rows<T>(
  db: PGliteInterface,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** 한 행을 기대하는 쿼리. */
export async function one<T>(
  db: PGliteInterface,
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const result = await rows<T>(db, sql, params);
  if (result.length !== 1) {
    throw new Error(`한 행을 기대했지만 ${result.length}행: ${sql}`);
  }
  return result[0];
}

/** 지정한 역할로 fn 을 실행하고 원래 역할(postgres)로 돌아온다. */
export async function asRole<T>(
  db: PGliteInterface,
  role: 'anon' | 'authenticated' | 'service_role',
  fn: () => Promise<T>,
): Promise<T> {
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

// ---------------------------------------------------------------------------
// 테스트 데이터 도우미. 필수 컬럼만 채우고 id 를 돌려준다.
// ---------------------------------------------------------------------------

export async function insertUser(
  db: PGliteInterface,
  providerId: string,
): Promise<number> {
  const row = await one<{ id: number }>(
    db,
    `insert into users (provider, provider_id, nickname)
     values ('kakao', $1, '사장님') returning id`,
    [providerId],
  );
  return row.id;
}

/** 사용자와 그 사용자의 트럭을 함께 만든다. */
export async function insertTruck(
  db: PGliteInterface,
  key: string,
): Promise<{ userId: number; truckId: number }> {
  const userId = await insertUser(db, `user-${key}`);
  const row = await one<{ id: number }>(
    db,
    `insert into food_trucks (owner_id, name, share_slug)
     values ($1, $2, $3) returning id`,
    [userId, `트럭 ${key}`, `slug-${key}`],
  );
  return { userId, truckId: row.id };
}

export async function insertMenu(
  db: PGliteInterface,
  truckId: number,
  menu: {
    name: string;
    price: number;
    isActive?: boolean;
    soldOutDate?: string | null;
  },
): Promise<number> {
  const row = await one<{ id: number }>(
    db,
    `insert into menus (food_truck_id, name, price, is_active, sold_out_date)
     values ($1, $2, $3, $4, $5) returning id`,
    [
      truckId,
      menu.name,
      menu.price,
      menu.isActive ?? true,
      menu.soldOutDate ?? null,
    ],
  );
  return row.id;
}

export async function insertSession(
  db: PGliteInterface,
  truckId: number,
  sessionDate: string,
  status: 'preparing' | 'open' | 'closed' = 'preparing',
): Promise<number> {
  const row = await one<{ id: number }>(
    db,
    `insert into store_sessions (food_truck_id, session_date, status)
     values ($1, $2, $3) returning id`,
    [truckId, sessionDate, status],
  );
  return row.id;
}

export async function insertSessionMenu(
  db: PGliteInterface,
  sessionId: number,
  menuId: number | null,
  name: string,
  price: number,
): Promise<number> {
  const row = await one<{ id: number }>(
    db,
    `insert into session_menus (session_id, menu_id, name, price)
     values ($1, $2, $3, $4) returning id`,
    [sessionId, menuId, name, price],
  );
  return row.id;
}
