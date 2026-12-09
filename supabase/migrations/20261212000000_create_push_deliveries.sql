-- 오픈 알림 발송 큐: 테이블 push_deliveries + DB 함수(RPC) claim_push_deliveries
--
-- 목적
--   트럭이 오픈하면 서버(OpenNotificationService)가 보낼 대상마다 한 행씩 넣고(enqueue),
--   서버 안 작업자(PushDeliveryWorker)가 2초마다 꺼내(claim) 웹 푸시를 보낸다.
--   서버가 재시작되거나 여러 대여도 남은 발송을 이어서, 한 번만 꺼내 처리한다.
--
-- 행의 수명
--   1. 넣을 때: push_subscription_id · payload(서비스 워커가 받는 JSON). attempts = 0, next_attempt_at = now().
--   2. claim: 보낼 때가 됐고(next_attempt_at <= now()) 아무도 잡고 있지 않은(locked_until 이 없거나 지난) 행을 잡아
--      locked_until = now() + 임대 시간, attempts + 1 로 바꾼다. 작업자가 임대 시간 안에 끝내지 못하면(서버가 죽는 등)
--      임대가 끝난 뒤 다른 작업자(또는 재시작한 서버)가 다시 잡는다.
--   3. 결과(서버가 처리): 성공·포기·1시간(TTL) 지남은 행 삭제, 다시 시도할 실패는 next_attempt_at 을 미루고 locked_until = null.
--      푸시 서비스가 404·410 이면 브라우저 구독을 지우고, 이 행도 FK cascade 로 함께 지워진다.
--
-- 동시성
--   claim 은 `for update skip locked` 로 행을 고른다. 서버가 여러 대여도 같은 행을 동시에 잡지 않는다
--   (다른 트랜잭션이 잡고 있는 행은 건너뛰고, 커밋 뒤에는 locked_until 이 미래라 조건에서 빠진다).
--
-- 오류 (raise exception using message = ..., errcode P0001)
--   p_limit 이 null 이거나 1~1000 밖이면 'INVALID_CLAIM_LIMIT'.
--   p_lease_seconds 가 null 이거나 1~3600 밖이면 'INVALID_LEASE_SECONDS'.
--   서버는 상수(50, 120)로 부르므로 정상 운영에서는 나오지 않는다.
--
-- 남은 전달 시간(remaining_ttl_seconds)
--   알림은 행을 만든 뒤 1시간(서버 OPEN_NOTIFICATION_TTL_SECONDS = 3600 과 같은 값)까지만 전달한다.
--   claim 이 DB 시각 기준 남은 초(0~3600, 내림)를 함께 돌려주어 서버·DB 시계 차이 없이 판단한다.
--   서버는 0 이면 보내지 않고 지우고, 아니면 이 값을 푸시 서비스 TTL 로 준다.
--
-- 권한
--   테이블은 다른 알림 테이블처럼 RLS 를 켜고 정책을 두지 않는다(service_role 만 읽고 쓴다. payload·구독을 공개하지 않는다).
--   함수는 security invoker(호출자 권한)이고 실행 권한은 service_role 에만 준다(public·anon·authenticated 는 회수).
--
-- 멱등: if not exists · create or replace 라 여러 번 적용해도 된다.
--
-- 수동 확인 예시(SQL 편집기, 트랜잭션 안에서 실행하고 되돌린다):
--   begin;
--   select * from claim_push_deliveries(50, 120);  -- id | push_subscription_id | endpoint | ... | created_at | remaining_ttl_seconds
--   select claim_push_deliveries(0, 120);          -- ERROR: INVALID_CLAIM_LIMIT
--   rollback;

create table if not exists push_deliveries (
  id bigint generated always as identity primary key,
  push_subscription_id bigint not null
    references push_subscriptions (id) on delete cascade,
  -- 서비스 워커가 받는 알림 JSON(공개 정보만, API_SPEC 7장 "내용")
  payload jsonb not null,
  -- claim 한 횟수(= 보내려고 시도한 횟수). 서버는 3번까지 시도한다.
  attempts integer not null default 0 check (attempts >= 0),
  -- 이 시각부터 보낼 수 있다(다시 시도할 때 서버가 미룬다).
  next_attempt_at timestamptz not null default now(),
  -- 작업자가 잡고 있는 기한(임대). null 이거나 지났으면 아무도 잡고 있지 않다.
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

-- claim 이 보낼 때가 된 행을 고른다.
create index if not exists push_deliveries_next_attempt_at_idx
  on push_deliveries (next_attempt_at);

-- 브라우저 구독을 지울 때(404·410, 보관 기간 정리) cascade 로 이 행을 찾는다.
create index if not exists push_deliveries_push_subscription_id_idx
  on push_deliveries (push_subscription_id);

alter table push_deliveries enable row level security;

create or replace function public.claim_push_deliveries(
  p_limit integer,
  p_lease_seconds integer
)
returns table (
  id bigint,
  push_subscription_id bigint,
  endpoint text,
  p256dh text,
  auth text,
  payload jsonb,
  attempts integer,
  created_at timestamptz,
  remaining_ttl_seconds integer
)
language plpgsql
security invoker
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception using message = 'INVALID_CLAIM_LIMIT';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception using message = 'INVALID_LEASE_SECONDS';
  end if;

  return query
  with picked as (
    -- 보낼 때가 이른 순(같으면 먼저 넣은 순). 다른 트랜잭션이 잡은 행은 기다리지 않고 건너뛴다.
    select d.id
      from push_deliveries as d
     where d.next_attempt_at <= now()
       and (d.locked_until is null or d.locked_until < now())
     order by d.next_attempt_at, d.id
     limit p_limit
     for update skip locked
  ),
  claimed as (
    update push_deliveries as d
       set locked_until = now() + make_interval(secs => p_lease_seconds),
           attempts = d.attempts + 1
      from picked
     where d.id = picked.id
    returning d.id, d.push_subscription_id, d.payload, d.attempts,
              d.next_attempt_at, d.created_at
  )
  select c.id, c.push_subscription_id, s.endpoint, s.p256dh, s.auth,
         c.payload, c.attempts, c.created_at,
         greatest(
           0,
           least(
             3600,
             floor(extract(epoch from (c.created_at + interval '1 hour' - now())))
           )
         )::integer
    from claimed as c
    join push_subscriptions as s on s.id = c.push_subscription_id
   order by c.next_attempt_at, c.id;
end;
$$;

revoke execute on function public.claim_push_deliveries(integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_push_deliveries(integer, integer)
  to service_role;
