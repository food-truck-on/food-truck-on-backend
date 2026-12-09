-- 오래된 알림 구독 정리 DB 함수(RPC): purge_stale_subscriptions
--
-- 목적
--   손님은 로그인하지 않아 앱을 지운 브라우저의 주변 구독(NOTIFICATION-2)이 영원히 남을 수 있다.
--   손님 위치(구독 지점)를 필요 이상 오래 두지 않도록, 마지막 갱신 뒤 보관 일수가 지난 주변 구독을 지운다.
--   서버(SubscriptionRetentionService)가 기동 후·24시간마다 `NEARBY_SUBSCRIPTION_RETENTION_DAYS`(기본 90)로 부른다.
--
-- 규칙 (기준 시각 = now() - p_days 일. 기준 시각과 같으면 남긴다)
--   1. nearby_open_subscriptions 중 updated_at 이 기준 시각보다 이른 행을 지운다.
--      손님이 같은 값으로 다시 구독(upsert → on conflict do update)해도 updated_at 트리거가 돌아 기간이 다시 시작된다.
--   2. 그 뒤 트럭 구독(truck_open_subscriptions)도 주변 구독도 하나도 없고, updated_at 이 같은 기준 시각보다
--      이른 push_subscriptions(어디에도 쓰이지 않는 브라우저 구독)를 지운다.
--      트럭 구독은 손님이 끌 때까지 유지하므로, 트럭 구독이 하나라도 있는 브라우저 구독은 기간과 무관하게 남긴다.
--   3. 지운 행 수를 한 행으로 돌려준다: (nearby_deleted, push_deleted).
--
-- 동시 구독과의 경쟁
--   같은 브라우저가 정리 중에 다시 구독하면 push_subscriptions upsert 가 updated_at 을 지금으로 바꾼다.
--   READ COMMITTED 에서 delete 는 잠금을 기다린 뒤 새 행 버전으로 updated_at 조건을 다시 확인하므로 지우지 않는다.
--   정리가 먼저 지웠다면 다시 구독한 쪽의 upsert 가 새 행을 만든다(손님 쪽은 정상 204).
--
-- 오류
--   p_days 가 null 이거나 1 보다 작으면 `raise exception using message = 'INVALID_RETENTION_DAYS'` (errcode P0001).
--   서버는 값을 1~3650 으로 검증해 넘기므로 정상 운영에서는 나오지 않는다.
--
-- 권한
--   security invoker(호출자 권한으로 실행). 서버는 service_role 키로만 부르므로 실행 권한도
--   service_role 에만 준다(public·anon·authenticated 는 회수). 테이블 RLS 는 기존대로 켜 둔다.
--
-- 멱등: create or replace 라 여러 번 적용해도 된다.
--
-- 수동 확인 예시(SQL 편집기, 트랜잭션 안에서 실행하고 되돌린다):
--   begin;
--   select * from purge_stale_subscriptions(90);   -- nearby_deleted | push_deleted
--   select purge_stale_subscriptions(0);           -- ERROR: INVALID_RETENTION_DAYS
--   rollback;
create or replace function public.purge_stale_subscriptions(p_days integer)
returns table (nearby_deleted integer, push_deleted integer)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cutoff timestamptz;
begin
  if p_days is null or p_days < 1 then
    raise exception using message = 'INVALID_RETENTION_DAYS';
  end if;
  v_cutoff := now() - make_interval(days => p_days);

  delete from nearby_open_subscriptions as s
   where s.updated_at < v_cutoff;
  get diagnostics nearby_deleted = row_count;

  delete from push_subscriptions as p
   where p.updated_at < v_cutoff
     and not exists (
       select 1 from truck_open_subscriptions as t
        where t.push_subscription_id = p.id
     )
     and not exists (
       select 1 from nearby_open_subscriptions as n
        where n.push_subscription_id = p.id
     );
  get diagnostics push_deleted = row_count;

  return next;
end;
$$;

revoke execute on function public.purge_stale_subscriptions(integer)
  from public, anon, authenticated;
grant execute on function public.purge_stale_subscriptions(integer)
  to service_role;
