-- 예전(TypeORM) 백엔드가 만든 테이블 보정: users · food_trucks · session_menus
--
-- 배경
--   운영 Supabase 에는 예전 백엔드가 만든 users·food_trucks·session_menus 가 이미 있었다.
--   20261207·20261208 은 `create table if not exists` 라서 이 세 테이블은 만들지 않고 건너뛰었다.
--   그래서 운영에는 서버가 쓰는 컬럼·제약 이름이 없다.
--     - food_trucks: share_slug 없음(대신 share_url not null unique), 제약 food_trucks_owner_id_key·food_trucks_share_slug_key 없음
--       → 손님 API 500(column food_trucks.share_slug does not exist), 트럭 등록 실패.
--         서버는 23505 오류의 제약 **이름**으로 사장님 중복·slug 중복을 구분하므로 이름까지 맞아야 한다.
--     - session_menus: 예전 구조(session_id → daily_sessions, menu_item_id → menu_items, is_sold_out). menu_id·created_at 없음
--       → open_store_session 의 스냅샷 insert 와 손님 상세 스냅샷 조회 실패.
--     - users: unique (provider, provider_id) 와 users_refresh_token_pair_check 없음.
--
-- 원칙
--   - 기존 데이터를 지우지 않고 살린다. 의미가 같은 예전 PK·FK(TypeORM 이름 PK_…·FK_…)는 그대로 둔다.
--   - 모든 단계는 조건부(없을 때만)다. 이 마이그레이션들로 처음부터 만든 DB(fresh)에서는 아무것도 바꾸지 않고,
--     여러 번 적용해도 같은 결과가 된다(멱등).
--   - 한 번에(한 트랜잭션으로) 실행한다. 중간에 예외가 나면 전부 되돌아간다.
--     (SQL 편집기에서 파일 전체를 한 번에 실행하면 한 트랜잭션이다. supabase db push 도 파일마다 트랜잭션이다.)

-- ---------------------------------------------------------------------------
-- 1. food_trucks
--   1) owner_id 가 겹치는 행이 있으면 unique 를 걸 수 없다. 데이터를 임의로 지우지 않고 이유를 알리며 멈춘다.
--   2) share_slug 가 없으면 추가하고, 비어 있는 행을 서버 규칙(소문자+숫자 10자, src/food-trucks/share-url.ts 와 같은 문자)으로 채운다.
--      행마다 무작위로 만들고 이미 쓰는 값이면 다시 만든다. 기존 트럭의 예전 공유 링크(share_url)는 쓸 수 없게 된다.
--      (서버는 암호학적 난수를 쓰지만 slug 는 공개 식별자라 여기서는 random() 으로 충분하다.)
--   3) share_url 이 있으면 not null 만 푼다(값·unique 는 보존). 새 트럭은 share_url 을 넣지 않는다.
--   4) 서버가 이름으로 구분하는 unique 제약 두 개를 없을 때만 만든다.
-- ---------------------------------------------------------------------------
do $$
declare
  v_alphabet constant text := 'abcdefghijklmnopqrstuvwxyz0123456789';
  v_duplicates text;
  v_truck record;
  v_slug text;
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.food_trucks'::regclass
       and conname = 'food_trucks_owner_id_key'
  ) then
    select string_agg(owner_id::text, ', ' order by owner_id)
      into v_duplicates
      from (
        select owner_id
          from public.food_trucks
         group by owner_id
        having count(*) > 1
      ) d;
    if v_duplicates is not null then
      raise exception
        'food_trucks 에 사장님(owner_id)이 같은 트럭이 여러 대 있어 food_trucks_owner_id_key(사장님 1명당 트럭 1대)를 만들 수 없습니다. 중복 owner_id: %. 남길 트럭을 정해 나머지를 정리한 뒤 다시 실행하세요.',
        v_duplicates;
    end if;
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'food_trucks'
       and column_name = 'share_slug'
  ) then
    alter table public.food_trucks add column share_slug text;
  end if;

  for v_truck in
    select id from public.food_trucks where share_slug is null order by id
  loop
    loop
      select string_agg(substr(v_alphabet, 1 + floor(random() * 36)::integer, 1), '')
        into v_slug
        from generate_series(1, 10);
      exit when not exists (
        select 1 from public.food_trucks where share_slug = v_slug
      );
    end loop;
    update public.food_trucks set share_slug = v_slug where id = v_truck.id;
  end loop;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'food_trucks'
       and column_name = 'share_slug'
       and is_nullable = 'YES'
  ) then
    alter table public.food_trucks alter column share_slug set not null;
  end if;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'food_trucks'
       and column_name = 'share_url'
       and is_nullable = 'NO'
  ) then
    alter table public.food_trucks alter column share_url drop not null;
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.food_trucks'::regclass
       and conname = 'food_trucks_share_slug_key'
  ) then
    alter table public.food_trucks
      add constraint food_trucks_share_slug_key unique (share_slug);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.food_trucks'::regclass
       and conname = 'food_trucks_owner_id_key'
  ) then
    alter table public.food_trucks
      add constraint food_trucks_owner_id_key unique (owner_id);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. session_menus
--   예전 구조(menu_item_id 컬럼이 있음)이고 legacy_session_menus 가 아직 없을 때만:
--   1) 테이블을 legacy_session_menus 로 바꿔 예전 행을 그대로 보존한다(예전 FK·PK 도 함께 따라간다).
--   2) 새 테이블과 이름이 겹칠 수 있는 것을 비킨다.
--      - 시퀀스 session_menus_id_seq(예전 serial) → legacy_session_menus_id_seq. 있을 때만.
--        새 테이블의 identity 시퀀스가 같은 이름을 쓴다.
--      - 예전 테이블에 붙은 session_menus_… 이름의 인덱스 → legacy_session_menus_….
--        20261208 의 `create index if not exists session_menus_session_id_idx` 가 예전 테이블에 이미 만들어 두었다.
--   3) legacy_session_menus 에 RLS 를 켠다(정책 없음 → anon·authenticated 로는 읽고 쓸 수 없다).
--   그 다음 20261208 과 같은 정의로 새 session_menus 를 만든다(이미 있으면 건너뛴다).
--   open_store_session·import_yesterday_menus(plpgsql)는 실행할 때 이름으로 테이블을 찾으므로 다시 만들 필요가 없다.
-- ---------------------------------------------------------------------------
do $$
declare
  v_index record;
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'session_menus'
       and column_name = 'menu_item_id'
  ) and to_regclass('public.legacy_session_menus') is null then
    alter table public.session_menus rename to legacy_session_menus;

    if to_regclass('public.session_menus_id_seq') is not null
       and to_regclass('public.legacy_session_menus_id_seq') is null then
      alter sequence public.session_menus_id_seq rename to legacy_session_menus_id_seq;
    end if;

    for v_index in
      select c.relname
        from pg_index i
        join pg_class c on c.oid = i.indexrelid
       where i.indrelid = 'public.legacy_session_menus'::regclass
         and c.relname like 'session\_menus\_%'
    loop
      execute format(
        'alter index public.%I rename to %I',
        v_index.relname,
        'legacy_' || v_index.relname
      );
    end loop;

    alter table public.legacy_session_menus enable row level security;
  end if;
end
$$;

-- 세션 메뉴 스냅샷(20261208 과 같은 정의). 원본 메뉴가 지워져도 그날 판 이름·가격은 남긴다.
create table if not exists session_menus (
  id bigint generated always as identity primary key,
  session_id bigint not null references store_sessions (id) on delete cascade,
  menu_id bigint references menus (id) on delete set null,
  name text not null,
  price integer not null check (price >= 0),
  created_at timestamptz not null default now()
);

create index if not exists session_menus_session_id_idx
  on session_menus (session_id);

-- 서버는 service_role 키로만 접근한다. 정책을 두지 않아 anon·authenticated 키로는 읽고 쓸 수 없다.
alter table session_menus enable row level security;

-- ---------------------------------------------------------------------------
-- 3. users
--   1) unique (provider, provider_id) 를 없을 때만 만든다(이름은 20261207 이 자동으로 붙이는 이름과 같다).
--      예전 테이블에는 provider_id 만의 unique 가 있어 이보다 강하므로 기존 데이터로 실패하지 않는다.
--      서버 upsert(onConflict: provider,provider_id)가 이 unique 를 쓴다.
--   2) users_refresh_token_pair_check 를 없을 때만 `not valid` 로 만든다. 새로 쓰는 행부터 검사하고,
--      예전 행 때문에 적용이 실패하지 않는다.
--   users_provider_check 는 만들지 않는다. 예전 provider 는 enum 이라 이미 값이 제한되고,
--   문자열 비교 check 는 enum 라벨에 따라 실패할 수 있다.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.users'::regclass
       and conname = 'users_provider_provider_id_key'
  ) then
    alter table public.users
      add constraint users_provider_provider_id_key unique (provider, provider_id);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.users'::regclass
       and conname = 'users_refresh_token_pair_check'
  ) then
    alter table public.users
      add constraint users_refresh_token_pair_check
      check ((refresh_token_hash is null) = (refresh_token_expires_at is null))
      not valid;
  end if;
end
$$;

-- PostgREST(Supabase API)가 바뀐 컬럼·테이블을 바로 알도록 스키마 캐시를 다시 읽게 한다.
notify pgrst, 'reload schema';
