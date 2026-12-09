-- 영업 세션 DB 함수(RPC): 오픈(STORE-SESSION-2) · 어제 메뉴 가져오기(MENU-5)
--
-- 목적
--   supabase-js 는 여러 쓰기를 한 트랜잭션으로 묶을 수 없다. 오픈(상태 변경 + 메뉴 스냅샷)과
--   어제 메뉴 가져오기(메뉴 되살리기·생성 + 어제 스냅샷 잇기)를 함수 하나(= 트랜잭션 하나)로 처리해
--   중간에 실패하면 전부 되돌아가게 한다(서버의 되돌리기·보상 코드가 필요 없다).
--
-- 잠금
--   두 함수 모두 대상 세션 행을 `select ... for no key update` 로 잠근다. 같은 세션에 대한
--   오픈·가져오기·동시 오픈이 한 줄로 서서(직렬화) 차례로 실행되므로
--   "두 번 오픈해 스냅샷 두 벌", "가져오기 중 오픈", "동시 가져오기로 메뉴 중복 생성" 이 생기지 않는다.
--   가져오기는 어제 스냅샷 행과 대상 메뉴 행도 같은 방식으로 잠근다.
--   `for update` 가 아니라 `for no key update` 인 이유: 이 함수들은 키 컬럼(id)을 바꾸지 않으므로,
--   다른 테이블이 이 행을 FK 로 참조하며 거는 KEY SHARE 잠금(예: session_menus insert 가 store_sessions·menus 를
--   참조할 때)과 충돌하지 않게 한다. 같은 행을 바꾸려는 다른 쓰기(update·delete)와는 여전히 직렬화된다.
--   한계: 같은 메뉴를 동시에 삭제(MENU-4)하는 드문 경우 DB 가 교착을 감지해 한쪽이 500 이 될 수 있다.
--   다시 부르면 되고, 트랜잭션이라 데이터는 깨지지 않는다.
--
-- 오류
--   조건이 맞지 않으면 `raise exception using message = '<토큰>'` (errcode 기본 P0001).
--   서버(SessionsRepository)는 code = 'P0001' 이고 message 가 아래 토큰이면 도메인 오류(409/404)로,
--   그 밖의 오류는 원문을 로그로만 남기고 500 으로 바꾼다.
--     open_store_session     : SESSION_NOT_FOUND, SESSION_NOT_PREPARING, SESSION_MENU_REQUIRED
--     import_yesterday_menus : SESSION_NOT_FOUND, IMPORT_NOT_PREPARING
--
-- 권한
--   security invoker(호출자 권한으로 실행). 서버는 service_role 키로만 부르므로 실행 권한도
--   service_role 에만 준다(public·anon·authenticated 는 회수). 테이블 RLS 는 기존대로 켜 둔다.
--
-- 멱등: create or replace 라 여러 번 적용해도 된다.

-- ---------------------------------------------------------------------------
-- open_store_session: preparing 세션을 open 으로 바꾸고 판매 중 메뉴를 스냅샷으로 저장한다.
--   1. 세션 행 잠금. 없으면 SESSION_NOT_FOUND, preparing 이 아니면 SESSION_NOT_PREPARING.
--   2. status = 'open', opened_at = p_opened_at.
--   3. 그 세션의 기존 스냅샷을 지우고(이전 시도의 잔여 행, 항상 한 벌)
--      트럭의 판매 중(is_active) 메뉴 이름·가격을 id 순으로 session_menus 에 넣는다(품절 여부와 무관).
--   4. 넣은 행이 0개면 SESSION_MENU_REQUIRED (예외라 2·3 도 함께 되돌아간다).
--      서버가 미리 확인하지만, 확인 뒤 메뉴가 판매 중지·삭제된 경쟁을 여기서 다시 막는다.
--   5. 갱신된 세션 행을 돌려준다(한 행).
--
-- 수동 확인 예시(SQL 편집기, 트랜잭션 안에서 실행하고 되돌린다):
--   begin;
--   select id, status, opened_at from open_store_session(<세션 id>, now());
--   select menu_id, name, price from session_menus where session_id = <세션 id> order by id;
--   select open_store_session(<같은 세션 id>, now());  -- ERROR: SESSION_NOT_PREPARING
--   rollback;
-- ---------------------------------------------------------------------------
create or replace function public.open_store_session(
  p_session_id bigint,
  p_opened_at timestamptz
)
returns setof public.store_sessions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_session store_sessions%rowtype;
  v_inserted integer;
begin
  select * into v_session
    from store_sessions
   where id = p_session_id
     for no key update;
  if not found then
    raise exception using message = 'SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'preparing' then
    raise exception using message = 'SESSION_NOT_PREPARING';
  end if;

  update store_sessions
     set status = 'open',
         opened_at = p_opened_at
   where id = p_session_id
  returning * into v_session;

  delete from session_menus where session_id = p_session_id;

  insert into session_menus (session_id, menu_id, name, price)
  select p_session_id, m.id, m.name, m.price
    from menus m
   where m.food_truck_id = v_session.food_truck_id
     and m.is_active
   order by m.id;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    raise exception using message = 'SESSION_MENU_REQUIRED';
  end if;

  return next v_session;
end;
$$;

revoke execute on function public.open_store_session(bigint, timestamptz)
  from public, anon, authenticated;
grant execute on function public.open_store_session(bigint, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- import_yesterday_menus: 어제 세션의 메뉴 스냅샷으로 트럭 메뉴를 되살리거나 새로 만든다.
--   1. 오늘(대상) 세션 행 잠금. 없으면 SESSION_NOT_FOUND, preparing 이 아니면 IMPORT_NOT_PREPARING.
--   2. 어제 = 같은 트럭의 session_date - 1 세션. 없거나 스냅샷이 없으면 빈 결과.
--   3. 어제 스냅샷을 묶는다. 이전 서버 코드(TypeScript groupSnapshots)와 같은 규칙이다:
--        TS: 스냅샷을 id 순으로 보며 menuId 가 같은 스냅샷은 한 묶음
--          → SQL: group by menu_id (null 이 아닌 menu_id 는 같은 값끼리 한 묶음)
--        TS: menuId 가 null 인 스냅샷은 각자 한 묶음
--          → SQL: group by 두 번째 키 `case when menu_id is null then id end`
--                 (null 끼리 묶이지 않도록 null 인 행만 자기 id 로 나눈다)
--        TS: 묶음의 이름·가격은 첫(가장 작은 id) 스냅샷 값
--          → SQL: min(id) 로 첫 스냅샷을 찾아 그 행의 name·price 를 쓴다
--        TS: 묶음 순서는 첫 스냅샷 순서, sessionMenuIds 는 묶음의 스냅샷 id 들
--          → SQL: order by first_id, array_agg(id order by id)
--   4. 묶음마다
--        - menu_id 가 그 트럭의 메뉴면(행 잠금으로 확인): 판매 중이 아니면 is_active = true 로 되살린다.
--          이름·가격·품절 날짜는 바꾸지 않는다. 이미 판매 중이면 그대로 결과에 넣는다(갱신하지 않음).
--        - menu_id 가 null 이거나 그 트럭 메뉴에서 찾을 수 없으면: 스냅샷 이름·가격으로 메뉴를 만들고
--          그 묶음의 어제 스냅샷 menu_id 를 새 메뉴로 잇는다. 다음 호출부터는 되살림 대상이라 또 만들지 않는다(멱등).
--   5. 처리한 메뉴 행을 돌려준다(id 순, 중복 없음). 서버는 이 행 수를 imported_count 로 쓴다.
--
-- 수동 확인 예시(SQL 편집기, 트랜잭션 안에서 실행하고 되돌린다):
--   begin;
--   select id, name, price, is_active, sold_out_date from import_yesterday_menus(<오늘 세션 id>);
--   select id, name, price, is_active, sold_out_date from import_yesterday_menus(<같은 id>);  -- 같은 결과, 메뉴 수 그대로
--   select id, menu_id from session_menus where session_id = <어제 세션 id> order by id;     -- menu_id 가 모두 채워짐
--   rollback;
-- ---------------------------------------------------------------------------
create or replace function public.import_yesterday_menus(p_session_id bigint)
returns setof public.menus
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_session store_sessions%rowtype;
  v_yesterday_id bigint;
  v_group record;
  v_menu menus%rowtype;
  v_menu_ids bigint[] := '{}';
begin
  select * into v_session
    from store_sessions
   where id = p_session_id
     for no key update;
  if not found then
    raise exception using message = 'SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'preparing' then
    raise exception using message = 'IMPORT_NOT_PREPARING';
  end if;

  select id into v_yesterday_id
    from store_sessions
   where food_truck_id = v_session.food_truck_id
     and session_date = v_session.session_date - 1;
  if v_yesterday_id is null then
    return;
  end if;

  -- 읽는 동안 어제 스냅샷이 바뀌지 않게(메뉴 삭제의 menu_id set null 등) 잠근다.
  perform 1
     from session_menus
    where session_id = v_yesterday_id
      for no key update;

  for v_group in
    select g.menu_id, f.name, f.price, g.session_menu_ids
      from (
        select menu_id,
               min(id) as first_id,
               array_agg(id order by id) as session_menu_ids
          from session_menus
         where session_id = v_yesterday_id
         group by menu_id, case when menu_id is null then id end
      ) g
      join session_menus f on f.id = g.first_id
     order by g.first_id
  loop
    v_menu := null;
    if v_group.menu_id is not null then
      select * into v_menu
        from menus
       where id = v_group.menu_id
         and food_truck_id = v_session.food_truck_id
         for no key update;
    end if;

    if v_menu.id is not null then
      if not v_menu.is_active then
        update menus
           set is_active = true
         where id = v_menu.id
        returning * into v_menu;
      end if;
    else
      insert into menus (food_truck_id, name, price)
      values (v_session.food_truck_id, v_group.name, v_group.price)
      returning * into v_menu;

      update session_menus
         set menu_id = v_menu.id
       where session_id = v_yesterday_id
         and id = any (v_group.session_menu_ids);
    end if;

    v_menu_ids := array_append(v_menu_ids, v_menu.id);
  end loop;

  return query
    select *
      from menus
     where id = any (v_menu_ids)
     order by id;
end;
$$;

revoke execute on function public.import_yesterday_menus(bigint)
  from public, anon, authenticated;
grant execute on function public.import_yesterday_menus(bigint)
  to service_role;
