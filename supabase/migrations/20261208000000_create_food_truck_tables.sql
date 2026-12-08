-- 사장님 데이터 테이블: 푸드트럭 · 자주 가는 장소 · 메뉴 · 영업 세션 · 세션 메뉴 스냅샷
-- users 를 (직간접으로) 참조하는 테이블은 모두 on delete cascade 로 만든다(AUTH-4 회원탈퇴, seed:clear).
-- updated_at 갱신은 20261207000000_create_users.sql 의 public.set_updated_at() 을 재사용한다.

-- 푸드트럭. 사장님 1명당 1대.
create table if not exists food_trucks (
  id bigint generated always as identity primary key,
  owner_id bigint not null references users (id) on delete cascade,
  name text not null,
  -- 공유 페이지 /t/{share_slug} 의 식별자. 서버는 소문자+숫자 10자를 만든다(시드는 seed-{키}).
  share_slug text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 서버는 23505 오류의 제약 이름으로 owner 중복과 slug 중복을 구분한다. 이름을 바꾸지 않는다.
  constraint food_trucks_owner_id_key unique (owner_id),
  constraint food_trucks_share_slug_key unique (share_slug)
);

drop trigger if exists food_trucks_set_updated_at on food_trucks;
create trigger food_trucks_set_updated_at
  before update on food_trucks
  for each row
  execute function public.set_updated_at();

-- 자주 가는 장소
create table if not exists locations (
  id bigint generated always as identity primary key,
  food_truck_id bigint not null references food_trucks (id) on delete cascade,
  name text not null,
  address text not null,
  latitude numeric(10, 7) not null check (latitude between -90 and 90),
  longitude numeric(10, 7) not null check (longitude between -180 and 180),
  created_at timestamptz not null default now()
);

create index if not exists locations_food_truck_id_idx
  on locations (food_truck_id);

-- 메뉴. 품절 여부는 sold_out_date = 오늘(KST) 로 판단한다(날이 바뀌면 자동 해제).
create table if not exists menus (
  id bigint generated always as identity primary key,
  food_truck_id bigint not null references food_trucks (id) on delete cascade,
  name text not null,
  price integer not null check (price >= 0),
  sold_out_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists menus_food_truck_id_idx
  on menus (food_truck_id);

drop trigger if exists menus_set_updated_at on menus;
create trigger menus_set_updated_at
  before update on menus
  for each row
  execute function public.set_updated_at();

-- 영업 세션. 트럭마다 하루에 하나.
create table if not exists store_sessions (
  id bigint generated always as identity primary key,
  food_truck_id bigint not null references food_trucks (id) on delete cascade,
  session_date date not null,
  status text not null default 'preparing'
    check (status in ('preparing', 'open', 'closed')),
  location_id bigint references locations (id) on delete set null,
  location_label text,
  latitude numeric(10, 7) check (latitude between -90 and 90),
  longitude numeric(10, 7) check (longitude between -180 and 180),
  open_time time,
  close_time time,
  opened_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_sessions_food_truck_id_session_date_key
    unique (food_truck_id, session_date),
  -- 위도와 경도는 함께 저장되거나 함께 비워진다.
  constraint store_sessions_coordinates_pair_check
    check ((latitude is null) = (longitude is null))
);

drop trigger if exists store_sessions_set_updated_at on store_sessions;
create trigger store_sessions_set_updated_at
  before update on store_sessions
  for each row
  execute function public.set_updated_at();

-- 세션 메뉴 스냅샷. 원본 메뉴가 지워져도 그날 판 이름·가격은 남긴다.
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
alter table food_trucks enable row level security;
alter table locations enable row level security;
alter table menus enable row level security;
alter table store_sessions enable row level security;
alter table session_menus enable row level security;
