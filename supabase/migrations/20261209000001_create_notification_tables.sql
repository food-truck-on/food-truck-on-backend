-- 오픈 알림(웹 푸시) 구독 테이블: 브라우저 구독 · 트럭 오픈 구독(NOTIFICATION-1) · 주변 오픈 구독(NOTIFICATION-2)
--
-- - 손님은 로그인하지 않는다. 브라우저의 PushSubscription(endpoint + 암호화 키)이 손님 하나를 대신한다.
-- - endpoint 는 푸시 서비스(FCM·Mozilla·Apple·WNS) 주소다. 서버는 알려진 푸시 서비스 호스트만 받는다(SSRF 방지, 서버 검사).
-- - 트럭이 지워지면 그 트럭 구독도, 브라우저 구독이 지워지면 그 브라우저의 모든 구독도 함께 지운다(on delete cascade).
-- - updated_at 갱신은 20261207000000_create_users.sql 의 public.set_updated_at() 을 재사용한다.
-- - 멱등: if not exists · drop trigger if exists 라 여러 번 적용해도 된다.

-- 브라우저 푸시 구독. endpoint 하나 = 브라우저(서비스 워커) 하나.
-- 같은 endpoint 로 다시 구독하면 서버가 endpoint 기준 upsert 로 키(p256dh·auth)를 갱신한다.
create table if not exists push_subscriptions (
  id bigint generated always as identity primary key,
  endpoint text not null,
  -- 브라우저 공개키(P-256, base64url, 디코드 65바이트)와 인증 비밀(base64url, 디코드 16바이트). 서버가 형식을 검사한다.
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_key unique (endpoint)
);

drop trigger if exists push_subscriptions_set_updated_at on push_subscriptions;
create trigger push_subscriptions_set_updated_at
  before update on push_subscriptions
  for each row
  execute function public.set_updated_at();

-- 특정 트럭 오픈 알림 구독(NOTIFICATION-1). (브라우저, 트럭) 쌍마다 한 행.
-- 서버는 브라우저 하나당 100개까지만 받는다(서버 검사).
create table if not exists truck_open_subscriptions (
  push_subscription_id bigint not null
    references push_subscriptions (id) on delete cascade,
  food_truck_id bigint not null references food_trucks (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (push_subscription_id, food_truck_id)
);

-- 트럭이 오픈할 때 구독자를 찾는다(다음 단계: 오픈 알림 발송).
create index if not exists truck_open_subscriptions_food_truck_id_idx
  on truck_open_subscriptions (food_truck_id);

-- 주변 트럭 오픈 알림 구독(NOTIFICATION-2). 브라우저당 영역 하나(다시 구독하면 서버가 교체한다).
create table if not exists nearby_open_subscriptions (
  push_subscription_id bigint primary key
    references push_subscriptions (id) on delete cascade,
  latitude numeric(10, 7) not null check (latitude between -90 and 90),
  longitude numeric(10, 7) not null check (longitude between -180 and 180),
  -- 반경(m). CUSTOMER-1 의 radius 와 같은 범위.
  radius_m integer not null check (radius_m between 100 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists nearby_open_subscriptions_set_updated_at on nearby_open_subscriptions;
create trigger nearby_open_subscriptions_set_updated_at
  before update on nearby_open_subscriptions
  for each row
  execute function public.set_updated_at();

-- 트럭이 오픈할 때 위·경도 상자로 후보를 고른다(다음 단계: 오픈 알림 발송).
create index if not exists nearby_open_subscriptions_latitude_longitude_idx
  on nearby_open_subscriptions (latitude, longitude);

-- 서버는 service_role 키로만 접근한다. 정책을 두지 않아 anon·authenticated 키로는 읽고 쓸 수 없다.
-- (구독에는 손님 위치와 푸시 주소가 들어 있어 공개하지 않는다.)
alter table push_subscriptions enable row level security;
alter table truck_open_subscriptions enable row level security;
alter table nearby_open_subscriptions enable row level security;
