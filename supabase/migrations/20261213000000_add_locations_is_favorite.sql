-- 자주 가는 장소 고정(별) 여부(LOCATION-5 토글, LOCATION-1·2 응답의 is_favorite).
-- 프론트가 고정한 장소를 목록 맨 위에 올려 보여 준다. 서버 목록 정렬은 그대로 id 오름차순이다.
-- 기존 행과 새로 추가하는 장소는 고정하지 않은 상태(false)로 시작한다.
-- 여러 번 적용해도 같은 결과가 되도록(멱등) 컬럼은 if not exists 로 더한다.

alter table public.locations
  add column if not exists is_favorite boolean not null default false;
