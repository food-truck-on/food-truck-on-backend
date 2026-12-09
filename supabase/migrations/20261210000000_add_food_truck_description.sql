-- 푸드트럭 소개글(FOOD-TRUCK-2 등록·FOOD-TRUCK-3 수정, CUSTOMER-2 상세 응답).
-- 선택 값이라 null 을 허용한다. 서버는 앞뒤 공백을 제거한 뒤 0~200자만 저장하고, 빈 문자열은 null 로 바꾼다.
-- 여러 번 적용해도 같은 결과가 되도록(멱등) 컬럼은 if not exists, 제약은 지운 뒤 다시 만든다.

alter table food_trucks
  add column if not exists description text;

alter table food_trucks
  drop constraint if exists food_trucks_description_length_check;

alter table food_trucks
  add constraint food_trucks_description_length_check
  check (char_length(description) <= 200);
