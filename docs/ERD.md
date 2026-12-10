# ERD (데이터베이스 구조)

푸드트럭-온 서버가 쓰는 Supabase(PostgreSQL) `public` 스키마의 테이블·관계·DB 함수를 한곳에 모은 문서다.

> **원본은 SQL 이다.** 이 문서는 [`supabase/migrations/`](../supabase/migrations/) 의 SQL 파일을 옮겨 적은 것이다. 이 문서와 SQL 이 다르면 **SQL 이 맞다.**
>
> **갱신 규칙**: 테이블·컬럼·제약·인덱스·관계·DB 함수(엔티티)를 바꾸는 PR 은 마이그레이션을 추가하면서 **이 문서도 함께 고친다.** 시드가 영향을 받으면 [SEED.md](./SEED.md) 도 함께 고친다.

- API 응답 모양: [API_SPEC.md](./API_SPEC.md)
- 시드 데이터 규칙: [SEED.md](./SEED.md)

---

## 1. 개요

### 1.1 마이그레이션 목록

Supabase SQL 편집기 또는 `supabase db push` 로 파일명 순서대로 적용한다. 모든 파일은 여러 번 적용해도 같은 결과가 되도록(멱등) 작성되어 있다.

| 파일 | 만든 것 |
|---|---|
| `20261207000000_create_users.sql` | `users` 테이블, `users_refresh_token_hash_key` 인덱스, 트리거 함수 `set_updated_at()`, `users_set_updated_at` 트리거, RLS |
| `20261208000000_create_food_truck_tables.sql` | `food_trucks`, `locations`, `menus`, `store_sessions`, `session_menus` 테이블과 인덱스·트리거, RLS |
| `20261209000000_create_session_rpc_functions.sql` | DB 함수 `open_store_session`, `import_yesterday_menus` 와 실행 권한 |
| `20261209000001_create_notification_tables.sql` | `push_subscriptions`, `truck_open_subscriptions`, `nearby_open_subscriptions` 테이블과 인덱스·트리거, RLS |
| `20261210000000_add_food_truck_description.sql` | `food_trucks.description` 컬럼, `food_trucks_description_length_check` 제약 |
| `20261211000000_create_purge_stale_subscriptions.sql` | DB 함수 `purge_stale_subscriptions` 와 실행 권한 |
| `20261212000000_create_push_deliveries.sql` | `push_deliveries` 테이블과 인덱스, RLS, DB 함수 `claim_push_deliveries` 와 실행 권한 |
| `20261213000000_add_locations_is_favorite.sql` | `locations.is_favorite` 컬럼(`not null default false`) |
| `20261214000000_reconcile_legacy_tables.sql` | 예전(TypeORM) 테이블이 있던 DB 보정: `food_trucks.share_slug`·`food_trucks_owner_id_key`·`food_trucks_share_slug_key`, 예전 `session_menus` → `legacy_session_menus` 후 새 `session_menus`, `users_provider_provider_id_key`·`users_refresh_token_pair_check`(`not valid`). 새 DB 에서는 아무것도 바꾸지 않는다([1.4](#14-운영-db-의-예전-typeorm-테이블과의-차이)) |

### 1.2 테이블 한눈에 보기

| 테이블 | 내용 | 부모(FK) |
|---|---|---|
| `users` | 사장님(소셜 로그인 사용자) | - |
| `food_trucks` | 푸드트럭. 사장님 1명당 1대 | `users` |
| `locations` | 자주 가는 장소 | `food_trucks` |
| `menus` | 메뉴 | `food_trucks` |
| `store_sessions` | 영업 세션. 트럭마다 하루에 하나 | `food_trucks`, `locations` |
| `session_menus` | 세션 메뉴 스냅샷(그날 판 이름·가격) | `store_sessions`, `menus` |
| `push_subscriptions` | 브라우저 웹 푸시 구독. `endpoint` 하나 = 브라우저 하나 | - |
| `truck_open_subscriptions` | 특정 트럭 오픈 알림 구독(NOTIFICATION-1) | `push_subscriptions`, `food_trucks` |
| `nearby_open_subscriptions` | 주변 트럭 오픈 알림 구독(NOTIFICATION-2). 브라우저당 하나 | `push_subscriptions` |
| `push_deliveries` | 오픈 알림 발송 큐 | `push_subscriptions` |

### 1.3 공통 규칙

- 모든 테이블의 `id` 는 `bigint generated always as identity` 다(복합 키·FK 를 PK 로 쓰는 `truck_open_subscriptions`·`nearby_open_subscriptions` 제외). insert 에서 `id` 값을 지정할 수 없다(`overriding system value` 없이).
- 시각은 모두 `timestamptz`, `created_at` 은 `not null default now()` 다.
- `updated_at` 이 있는 테이블은 `before update` 트리거가 `public.set_updated_at()` 으로 `updated_at = now()` 를 넣는다(표의 "updated_at 트리거" 참고).
- 위도·경도는 `numeric(10, 7)` 이고 위도 `-90 ~ 90`, 경도 `-180 ~ 180` check 가 걸려 있다.
- 모든 FK 는 `on delete cascade` 또는 `on delete set null` 이다. 부모 행을 지울 때 FK 때문에 거절되는 경우는 없다([4장](#4-삭제-연쇄-요약)).

### 1.4 운영 DB 의 예전(TypeORM) 테이블과의 차이

이 문서의 2~6장은 마이그레이션으로 처음부터 만든 DB(새 DB) 기준이다. 운영 Supabase 에는 예전(TypeORM) 백엔드가 만든 `users`·`food_trucks`·`session_menus`(와 `daily_sessions`·`menu_items` 등)가 먼저 있었고, 20261207·20261208 의 `create table if not exists` 가 이 세 테이블을 건너뛰었다. `20261214000000_reconcile_legacy_tables.sql` 이 기존 데이터를 살리며 서버가 쓰는 컬럼·제약 이름을 맞춘다. 보정 뒤에도 남는 차이(서버 동작에는 영향 없음)는 다음과 같다.

| 테이블 | 운영에 남는 차이 |
|---|---|
| `users` | `id` 가 `integer`(serial, 시퀀스 `users_id_seq`). `provider` 가 enum 이고 `provider_id`·`nickname` 이 `varchar`, 시각이 `timestamp`(시간대 없음). 예전 컬럼 `access_token`·`deleted_at` 이 더 있다. PK 이름이 `PK_…`, `provider_id` 만의 unique `UQ_…` 가 더 있다. `users_provider_check` 는 없다(enum 이 값을 제한한다). `users_refresh_token_pair_check` 는 `not valid`(보정 뒤 쓰는 행부터 검사) |
| `food_trucks` | `id`·`owner_id` 가 `integer`, `name` 이 `varchar`, 시각이 `timestamp`. PK·FK 이름이 `PK_…`·`FK_…`. 예전 공유 주소 `share_url`(`varchar`, unique `UQ_…`)이 null 허용으로 남는다(새 트럭은 `null`). 보정 때 기존 트럭에 새 `share_slug` 를 만들었으므로 예전 공유 링크는 쓸 수 없다 |
| `legacy_session_menus` | 예전 `session_menus` 를 이름만 바꿔 보존한 것(행·PK·FK 그대로, 시퀀스 `legacy_session_menus_id_seq`, 인덱스 `legacy_session_menus_session_id_idx`). `session_id` → `daily_sessions`, `menu_item_id` → `menu_items`, `is_sold_out`. RLS 켜짐·정책 없음. 서버는 쓰지 않는다 |
| `session_menus` | 보정 때 20261208 과 같은 정의로 새로 만들었다(비어 있는 상태로 시작) |

- `daily_sessions`·`menu_items` 등 그 밖의 예전 테이블과 그 RLS 여부는 이 마이그레이션의 범위 밖이다.
- 예전 테이블을 운영과 같은 구조로 만든 뒤 마이그레이션 전체를 적용하는 테스트: `supabase/tests/legacy-reconcile.spec.ts`.

---

## 2. 관계도

FK 기준. 관계선 이름은 `자식 FK 컬럼 / ON DELETE 동작` 이다. 타입은 줄여 적었다(`numeric(10, 7)` → `numeric`). 정확한 타입은 [3장](#3-테이블별-상세) 표를 본다.

```mermaid
erDiagram
    users ||--o| food_trucks : "owner_id / CASCADE"
    food_trucks ||--o{ locations : "food_truck_id / CASCADE"
    food_trucks ||--o{ menus : "food_truck_id / CASCADE"
    food_trucks ||--o{ store_sessions : "food_truck_id / CASCADE"
    locations |o--o{ store_sessions : "location_id / SET NULL"
    store_sessions ||--o{ session_menus : "session_id / CASCADE"
    menus |o--o{ session_menus : "menu_id / SET NULL"
    push_subscriptions ||--o{ truck_open_subscriptions : "push_subscription_id / CASCADE"
    food_trucks ||--o{ truck_open_subscriptions : "food_truck_id / CASCADE"
    push_subscriptions ||--o| nearby_open_subscriptions : "push_subscription_id / CASCADE"
    push_subscriptions ||--o{ push_deliveries : "push_subscription_id / CASCADE"

    users {
        bigint id PK
        text provider
        text provider_id
        text nickname
        text refresh_token_hash UK
        timestamptz refresh_token_expires_at
        timestamptz created_at
        timestamptz updated_at
    }
    food_trucks {
        bigint id PK
        bigint owner_id FK, UK
        text name
        text share_slug UK
        timestamptz created_at
        timestamptz updated_at
        text description
    }
    locations {
        bigint id PK
        bigint food_truck_id FK
        text name
        text address
        numeric latitude
        numeric longitude
        timestamptz created_at
        boolean is_favorite
    }
    menus {
        bigint id PK
        bigint food_truck_id FK
        text name
        integer price
        date sold_out_date
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    store_sessions {
        bigint id PK
        bigint food_truck_id FK
        date session_date
        text status
        bigint location_id FK
        text location_label
        numeric latitude
        numeric longitude
        time open_time
        time close_time
        timestamptz opened_at
        timestamptz closed_at
        timestamptz created_at
        timestamptz updated_at
    }
    session_menus {
        bigint id PK
        bigint session_id FK
        bigint menu_id FK
        text name
        integer price
        timestamptz created_at
    }
    push_subscriptions {
        bigint id PK
        text endpoint UK
        text p256dh
        text auth
        timestamptz created_at
        timestamptz updated_at
    }
    truck_open_subscriptions {
        bigint push_subscription_id PK, FK
        bigint food_truck_id PK, FK
        timestamptz created_at
    }
    nearby_open_subscriptions {
        bigint push_subscription_id PK, FK
        numeric latitude
        numeric longitude
        integer radius_m
        timestamptz created_at
        timestamptz updated_at
    }
    push_deliveries {
        bigint id PK
        bigint push_subscription_id FK
        jsonb payload
        integer attempts
        timestamptz next_attempt_at
        timestamptz locked_until
        timestamptz created_at
    }
```

- `users` → `food_trucks` 는 `owner_id` 가 unique 라 1:0..1(사장님 1명당 트럭 최대 1대)이다.
- `push_subscriptions` → `nearby_open_subscriptions` 는 `push_subscription_id` 가 PK 라 1:0..1(브라우저당 주변 구독 최대 하나)이다.
- `users.refresh_token_hash` 의 UK 는 제약이 아니라 `refresh_token_hash is not null` 인 행에만 걸린 unique 부분 인덱스다.
- 복합 unique(`users (provider, provider_id)`, `store_sessions (food_truck_id, session_date)`)는 관계도에 표시하지 않는다. [3장](#3-테이블별-상세) 표를 본다.

---

## 3. 테이블별 상세

표의 열: **null** 은 `null` 허용 여부(✓ = 허용), **제약** 은 PK·FK·unique·check. 제약 이름은 SQL 에 이름을 적은 것과, 서버가 오류의 제약 이름으로 분기하는 것만 적었다(그 밖에는 PostgreSQL 이 자동으로 이름을 붙인다).

### 3.1 `users`

사장님(소셜 로그인 사용자).

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `provider` | `text` | | | check `provider in ('kakao', 'google')` | 소셜 로그인 제공자 |
| `provider_id` | `text` | | | unique `(provider, provider_id)` | 제공자 쪽 사용자 id |
| `nickname` | `text` | | | | 닉네임 |
| `refresh_token_hash` | `text` | ✓ | | `users_refresh_token_pair_check`, unique 부분 인덱스 `users_refresh_token_hash_key` | refresh token 의 SHA-256 hex 해시(원문은 저장하지 않는다). `null` 이면 로그아웃 상태 |
| `refresh_token_expires_at` | `timestamptz` | ✓ | | `users_refresh_token_pair_check` | refresh token 만료 시각 |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신 |

- 테이블 제약
  - unique `(provider, provider_id)` — 같은 제공자 계정으로는 한 명만 가입된다. 서버는 오류 코드(`23505`)로만 판단한다(제약 이름은 보지 않는다).
  - `users_refresh_token_pair_check`: `(refresh_token_hash is null) = (refresh_token_expires_at is null)` — 해시와 만료 시각은 함께 저장되거나 함께 비워진다.
- 인덱스: `users_refresh_token_hash_key` — `unique (refresh_token_hash) where refresh_token_hash is not null`. refresh 재발급 때 해시로 사용자를 찾는다.
- updated_at 트리거: `users_set_updated_at`
- 참조됨: `food_trucks.owner_id` (`on delete cascade`)

### 3.2 `food_trucks`

푸드트럭. 사장님 1명당 1대.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `owner_id` | `bigint` | | | FK → `users(id)` `on delete cascade`, unique `food_trucks_owner_id_key` | 사장님 |
| `name` | `text` | | | | 트럭 이름 |
| `share_slug` | `text` | | | unique `food_trucks_share_slug_key` | 공유 페이지 `/t/{share_slug}` 식별자. 서버는 소문자+숫자 10자를 만든다(시드는 `seed-{키}`) |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신 |
| `description` | `text` | ✓ | | check `food_trucks_description_length_check`: `char_length(description) <= 200` | 소개글(선택). 서버는 앞뒤 공백을 지운 뒤 0~200자만 저장하고 빈 문자열은 `null` 로 바꾼다 |

- 서버(`src/food-trucks/food-trucks.repository.ts`)는 `23505` 오류의 제약 이름으로 사장님 중복(`food_trucks_owner_id_key`)과 slug 중복(`food_trucks_share_slug_key`)을 구분한다. **이 두 이름은 바꾸지 않는다.**
- 인덱스: PK·unique 제약이 만드는 인덱스 외 따로 없음.
- updated_at 트리거: `food_trucks_set_updated_at`
- 참조됨: `locations`·`menus`·`store_sessions`·`truck_open_subscriptions` 의 `food_truck_id` (모두 `on delete cascade`)

### 3.3 `locations`

자주 가는 장소.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `food_truck_id` | `bigint` | | | FK → `food_trucks(id)` `on delete cascade` | |
| `name` | `text` | | | | 장소 이름 |
| `address` | `text` | | | | 주소 |
| `latitude` | `numeric(10, 7)` | | | check `latitude between -90 and 90` | 위도 |
| `longitude` | `numeric(10, 7)` | | | check `longitude between -180 and 180` | 경도 |
| `created_at` | `timestamptz` | | `now()` | | |
| `is_favorite` | `boolean` | | `false` | | 목록 맨 위 고정(별) 여부. `LOCATION-5` 로 바꾼다. 서버 목록 정렬(`id` 오름차순)에는 쓰지 않는다 |

- 인덱스: `locations_food_truck_id_idx (food_truck_id)`
- updated_at 트리거: 없음(`updated_at` 컬럼 없음)
- 참조됨: `store_sessions.location_id` (`on delete set null`)

### 3.4 `menus`

메뉴. 품절 여부는 `sold_out_date = 오늘(KST)` 로 판단한다(날이 바뀌면 자동 해제).

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `food_truck_id` | `bigint` | | | FK → `food_trucks(id)` `on delete cascade` | |
| `name` | `text` | | | | 메뉴 이름 |
| `price` | `integer` | | | check `price >= 0` | 가격(원) |
| `sold_out_date` | `date` | ✓ | | | 품절 처리한 날짜. 오늘(KST)과 같으면 품절 |
| `is_active` | `boolean` | | `true` | | 판매 중 여부 |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신 |

- 인덱스: `menus_food_truck_id_idx (food_truck_id)`
- updated_at 트리거: `menus_set_updated_at`
- 참조됨: `session_menus.menu_id` (`on delete set null`)

### 3.5 `store_sessions`

영업 세션. 트럭마다 하루에 하나.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `food_truck_id` | `bigint` | | | FK → `food_trucks(id)` `on delete cascade`, unique `store_sessions_food_truck_id_session_date_key` | |
| `session_date` | `date` | | | unique `store_sessions_food_truck_id_session_date_key` | 영업 날짜 |
| `status` | `text` | | `'preparing'` | check `status in ('preparing', 'open', 'closed')` | 상태 |
| `location_id` | `bigint` | ✓ | | FK `store_sessions_location_id_fkey` → `locations(id)` `on delete set null` | 고른 자주 가는 장소 |
| `location_label` | `text` | ✓ | | | 위치 이름 |
| `latitude` | `numeric(10, 7)` | ✓ | | check `latitude between -90 and 90`, `store_sessions_coordinates_pair_check` | 위도 |
| `longitude` | `numeric(10, 7)` | ✓ | | check `longitude between -180 and 180`, `store_sessions_coordinates_pair_check` | 경도 |
| `open_time` | `time` | ✓ | | | 영업 시작 시각 |
| `close_time` | `time` | ✓ | | | 영업 종료 시각 |
| `opened_at` | `timestamptz` | ✓ | | | 오픈한 시각 |
| `closed_at` | `timestamptz` | ✓ | | | 영업종료한 시각 |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신 |

- 테이블 제약
  - `store_sessions_food_truck_id_session_date_key`: unique `(food_truck_id, session_date)` — 트럭마다 하루에 세션 하나.
  - `store_sessions_coordinates_pair_check`: `(latitude is null) = (longitude is null)` — 위도와 경도는 함께 저장되거나 함께 비워진다.
- 서버(`src/sessions/sessions.repository.ts`)는 제약 이름으로 분기한다. **이 두 이름은 바꾸지 않는다.**
  - `23505` + `store_sessions_food_truck_id_session_date_key` → 같은 트럭·날짜의 세션이 이미 있음
  - `23503` + `store_sessions_location_id_fkey`(PostgreSQL 기본 이름) → 확인 뒤 장소가 지워짐
- 장소(`locations`)가 지워지면 `location_id` 만 `null` 이 되고 `location_label`·`latitude`·`longitude` 는 그대로 남는다.
- 인덱스: PK·unique 제약이 만드는 인덱스 외 따로 없음.
- updated_at 트리거: `store_sessions_set_updated_at`
- 참조됨: `session_menus.session_id` (`on delete cascade`)

### 3.6 `session_menus`

세션 메뉴 스냅샷. 원본 메뉴가 지워져도 그날 판 이름·가격은 남긴다.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `session_id` | `bigint` | | | FK → `store_sessions(id)` `on delete cascade` | |
| `menu_id` | `bigint` | ✓ | | FK → `menus(id)` `on delete set null` | 원본 메뉴. 메뉴가 지워지면 `null` |
| `name` | `text` | | | | 그날 판 메뉴 이름 |
| `price` | `integer` | | | check `price >= 0` | 그날 판 가격 |
| `created_at` | `timestamptz` | | `now()` | | |

- 인덱스: `session_menus_session_id_idx (session_id)`
- updated_at 트리거: 없음(`updated_at` 컬럼 없음)

### 3.7 `push_subscriptions`

브라우저 웹 푸시 구독. `endpoint` 하나 = 브라우저(서비스 워커) 하나. 손님은 로그인하지 않으므로 이 행이 손님 하나를 대신한다.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `endpoint` | `text` | | | unique `push_subscriptions_endpoint_key` | 푸시 서비스 주소. 서버는 알려진 푸시 서비스 호스트만 받는다 |
| `p256dh` | `text` | | | | 브라우저 공개키(P-256, base64url). 서버가 형식을 검사한다 |
| `auth` | `text` | | | | 인증 비밀(base64url). 서버가 형식을 검사한다 |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신 |

- 같은 `endpoint` 로 다시 구독하면 서버가 `endpoint` 기준 upsert 로 키를 갱신한다.
- 인덱스: PK·unique 제약이 만드는 인덱스 외 따로 없음.
- updated_at 트리거: `push_subscriptions_set_updated_at`
- 참조됨: `truck_open_subscriptions`·`nearby_open_subscriptions`·`push_deliveries` 의 `push_subscription_id` (모두 `on delete cascade`)

### 3.8 `truck_open_subscriptions`

특정 트럭 오픈 알림 구독(NOTIFICATION-1). (브라우저, 트럭) 쌍마다 한 행.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `push_subscription_id` | `bigint` | | | PK `(push_subscription_id, food_truck_id)`, FK → `push_subscriptions(id)` `on delete cascade` | 브라우저 구독 |
| `food_truck_id` | `bigint` | | | PK `(push_subscription_id, food_truck_id)`, FK → `food_trucks(id)` `on delete cascade` | 구독한 트럭 |
| `created_at` | `timestamptz` | | `now()` | | |

- 서버는 브라우저 하나당 100개까지만 받는다(서버 검사, DB 제약 아님).
- 인덱스: `truck_open_subscriptions_food_truck_id_idx (food_truck_id)` — 트럭이 오픈할 때 구독자를 찾는다.
- updated_at 트리거: 없음(`updated_at` 컬럼 없음)

### 3.9 `nearby_open_subscriptions`

주변 트럭 오픈 알림 구독(NOTIFICATION-2). 브라우저당 영역 하나(다시 구독하면 서버가 교체한다).

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `push_subscription_id` | `bigint` | | | PK, FK → `push_subscriptions(id)` `on delete cascade` | 브라우저 구독 |
| `latitude` | `numeric(10, 7)` | | | check `latitude between -90 and 90` | 구독 지점 위도 |
| `longitude` | `numeric(10, 7)` | | | check `longitude between -180 and 180` | 구독 지점 경도 |
| `radius_m` | `integer` | | | check `radius_m between 100 and 5000` | 반경(m). CUSTOMER-1 의 `radius` 와 같은 범위 |
| `created_at` | `timestamptz` | | `now()` | | |
| `updated_at` | `timestamptz` | | `now()` | | 트리거가 갱신. 보관 기간([`purge_stale_subscriptions`](#53-purge_stale_subscriptions))의 기준 |

- 인덱스: `nearby_open_subscriptions_latitude_longitude_idx (latitude, longitude)` — 트럭이 오픈할 때 위·경도 상자로 후보를 고른다.
- updated_at 트리거: `nearby_open_subscriptions_set_updated_at`

### 3.10 `push_deliveries`

오픈 알림 발송 큐. 트럭이 오픈하면 서버가 보낼 대상마다 한 행씩 넣고, 서버 안 작업자가 [`claim_push_deliveries`](#54-claim_push_deliveries) 로 꺼내 보낸다. 성공·포기·1시간(TTL) 지남은 서버가 행을 지운다.

| 컬럼 | 타입 | null | 기본값 | 제약 | 설명 |
|---|---|---|---|---|---|
| `id` | `bigint` (identity always) | | 자동 증가 | PK | |
| `push_subscription_id` | `bigint` | | | FK → `push_subscriptions(id)` `on delete cascade` | 받을 브라우저 구독 |
| `payload` | `jsonb` | | | | 서비스 워커가 받는 알림 JSON(공개 정보만, [API_SPEC 7장](./API_SPEC.md#7-알림-notification) "내용") |
| `attempts` | `integer` | | `0` | check `attempts >= 0` | claim 한 횟수(= 보내려고 시도한 횟수). 서버는 3번까지 시도한다 |
| `next_attempt_at` | `timestamptz` | | `now()` | | 이 시각부터 보낼 수 있다(다시 시도할 때 서버가 미룬다) |
| `locked_until` | `timestamptz` | ✓ | | | 작업자가 잡고 있는 기한(임대). `null` 이거나 지났으면 아무도 잡고 있지 않다 |
| `created_at` | `timestamptz` | | `now()` | | 1시간 TTL 의 기준 |

- 인덱스
  - `push_deliveries_next_attempt_at_idx (next_attempt_at)` — claim 이 보낼 때가 된 행을 고른다.
  - `push_deliveries_push_subscription_id_idx (push_subscription_id)` — 브라우저 구독을 지울 때 cascade 로 이 행을 찾는다.
- 서버(`src/notifications/push-deliveries.repository.ts`)는 넣는 도중 브라우저 구독이 지워져 생긴 FK 위반(`23503`)을 오류 코드로 판단해 한 행씩 다시 넣는다(제약 이름은 보지 않는다).
- updated_at 트리거: 없음(`updated_at` 컬럼 없음)

---

## 4. 삭제 연쇄 요약

DB 가 FK 로 자동 처리하는 것만 적었다. 모든 FK 가 `cascade` 또는 `set null` 이라 부모 삭제가 FK 때문에 거절되지 않는다.

| 지우는 행 | 함께 지워짐 (`cascade`) | `null` 이 됨 (`set null`) | 영향 없음 |
|---|---|---|---|
| `users` (회원탈퇴 AUTH-4, `seed:clear`) | 그 사용자의 `food_trucks` → 그 트럭의 `locations`, `menus`, `store_sessions` → `session_menus`, `truck_open_subscriptions` | - (함께 지워지는 행끼리라 남는 행 없음) | `push_subscriptions`·`nearby_open_subscriptions`·`push_deliveries`(브라우저 쪽 데이터) |
| `food_trucks` | `locations`, `menus`, `store_sessions` → `session_menus`, `truck_open_subscriptions` | - | `users`, 브라우저 구독 |
| `locations` | - | `store_sessions.location_id` (`location_label`·좌표는 남음) | |
| `menus` | - | `session_menus.menu_id` (스냅샷 이름·가격은 남음) | |
| `store_sessions` | `session_menus` | - | `menus` |
| `push_subscriptions` (푸시 서비스 404·410, 보관 기간 정리) | `truck_open_subscriptions`, `nearby_open_subscriptions`, `push_deliveries` | - | `food_trucks` |

- `push_deliveries` 는 트럭을 참조하지 않는다. 트럭이 지워져도 이미 큐에 들어간 `push_deliveries` 행은 FK 로 지워지지 않는다.

---

## 5. DB 함수(RPC)

서버는 supabase-js 의 `rpc()` 로 부른다. 네 함수 모두 `language plpgsql`, `security invoker`, `set search_path = public` 이고 하나의 호출이 하나의 트랜잭션이다(중간에 예외가 나면 전부 되돌아간다).
조건이 맞지 않으면 `raise exception using message = '<토큰>'`(errcode `P0001`)으로 거절한다. 아래 "에러 토큰" 은 SQL 의 메시지 그대로다.

| 함수 | 인자 | 반환 | 에러 토큰 | 호출하는 서버 코드 | 동작 상세 |
|---|---|---|---|---|---|
| `open_store_session` | `p_session_id bigint`, `p_opened_at timestamptz` | `setof store_sessions` (한 행) | `SESSION_NOT_FOUND`, `SESSION_NOT_PREPARING`, `SESSION_MENU_REQUIRED` | `src/sessions/sessions.repository.ts` (`openWithSnapshot`) ← `src/sessions/sessions.service.ts` | [STORE-SESSION-2](./API_SPEC.md#store-session-2-오픈하기) |
| `import_yesterday_menus` | `p_session_id bigint` | `setof menus` | `SESSION_NOT_FOUND`, `IMPORT_NOT_PREPARING` | `src/sessions/sessions.repository.ts` (`importYesterdayMenus`) ← `src/sessions/session-menu-import.service.ts` | [MENU-5](./API_SPEC.md#menu-5-어제-메뉴-가져오기) |
| `purge_stale_subscriptions` | `p_days integer` | `table (nearby_deleted integer, push_deleted integer)` (한 행) | `INVALID_RETENTION_DAYS` | `src/notifications/subscription-retention.repository.ts` ← `src/notifications/subscription-retention.service.ts` | [7장 알림](./API_SPEC.md#7-알림-notification) "구독 보관 기간" |
| `claim_push_deliveries` | `p_limit integer`, `p_lease_seconds integer` | 아래 표 | `INVALID_CLAIM_LIMIT`, `INVALID_LEASE_SECONDS` | `src/notifications/push-deliveries.repository.ts` ← `src/notifications/push-delivery.worker.ts` | [7장 알림](./API_SPEC.md#7-알림-notification) "오픈 알림 발송" |

### 5.1 `open_store_session`

`preparing` 세션을 `open` 으로 바꾸고 판매 중 메뉴를 스냅샷으로 저장한다.

- 세션 행을 `for no key update` 로 잠근다. 없으면 `SESSION_NOT_FOUND`, `preparing` 이 아니면 `SESSION_NOT_PREPARING`.
- `status = 'open'`, `opened_at = p_opened_at` 으로 바꾸고, 그 세션의 기존 `session_menus` 를 지운 뒤 트럭의 `is_active` 메뉴 이름·가격을 `id` 순으로 넣는다(품절 여부와 무관).
- 넣은 행이 0개면 `SESSION_MENU_REQUIRED` (앞의 변경도 함께 되돌아간다).
- 서버는 토큰을 도메인 오류(409/404)로, 그 밖의 오류는 500 으로 바꾼다.

### 5.2 `import_yesterday_menus`

어제(같은 트럭의 `session_date - 1`) 세션의 메뉴 스냅샷으로 트럭 메뉴를 되살리거나 새로 만든다.

- 오늘(대상) 세션 행을 잠근다. 없으면 `SESSION_NOT_FOUND`, `preparing` 이 아니면 `IMPORT_NOT_PREPARING`.
- 어제 세션이 없거나 스냅샷이 없으면 빈 결과.
- 스냅샷 묶음마다: `menu_id` 가 그 트럭의 메뉴면 판매 중이 아닐 때 `is_active = true` 로 되살리고(이름·가격·품절 날짜는 그대로), `menu_id` 가 `null` 이거나 찾을 수 없으면 스냅샷 이름·가격으로 메뉴를 만들고 어제 스냅샷의 `menu_id` 를 새 메뉴로 잇는다(다시 불러도 또 만들지 않는다).
- 처리한 메뉴 행을 `id` 순, 중복 없이 돌려준다. 서버는 이 행 수를 `imported_count` 로 쓴다.

### 5.3 `purge_stale_subscriptions`

보관 기간이 지난 주변 구독과 쓰이지 않는 브라우저 구독을 지운다. 서버가 기동 후·24시간마다 `NEARBY_SUBSCRIPTION_RETENTION_DAYS`(기본 90)로 부른다.

- `p_days` 가 `null` 이거나 1 보다 작으면 `INVALID_RETENTION_DAYS`.
- 기준 시각 = `now() - p_days 일`(기준 시각과 같으면 남긴다).
  1. `nearby_open_subscriptions` 중 `updated_at` 이 기준 시각보다 이른 행을 지운다.
  2. 트럭 구독도 주변 구독도 없고 `updated_at` 이 기준 시각보다 이른 `push_subscriptions` 를 지운다(cascade 로 남은 `push_deliveries` 도 지워진다). 트럭 구독이 하나라도 있으면 기간과 무관하게 남긴다.
- 지운 행 수를 `(nearby_deleted, push_deleted)` 한 행으로 돌려준다.

### 5.4 `claim_push_deliveries`

보낼 때가 된 발송을 최대 `p_limit` 개 잡아(임대) 돌려준다.

- `p_limit` 이 `null` 이거나 1~1000 밖이면 `INVALID_CLAIM_LIMIT`, `p_lease_seconds` 가 `null` 이거나 1~3600 밖이면 `INVALID_LEASE_SECONDS`. 서버는 상수(50, 120)로 부른다.
- `next_attempt_at <= now()` 이고 `locked_until` 이 `null` 이거나 지난 행을 `next_attempt_at, id` 순으로 `for update skip locked` 로 골라 `locked_until = now() + p_lease_seconds 초`, `attempts + 1` 로 바꾼다. 서버가 여러 대여도 같은 행을 동시에 잡지 않는다.

반환 컬럼(행은 `next_attempt_at, id` 순으로 정렬):

| 컬럼 | 타입 | 설명 |
|---|---|---|
| `id` | `bigint` | `push_deliveries.id` |
| `push_subscription_id` | `bigint` | |
| `endpoint` | `text` | `push_subscriptions.endpoint` |
| `p256dh` | `text` | `push_subscriptions.p256dh` |
| `auth` | `text` | `push_subscriptions.auth` |
| `payload` | `jsonb` | |
| `attempts` | `integer` | 증가한 뒤의 값 |
| `created_at` | `timestamptz` | |
| `remaining_ttl_seconds` | `integer` | `created_at + 1시간` 까지 남은 초(DB 시각 기준, 내림, 0~3600). 서버는 0 이면 보내지 않고 지우고, 아니면 푸시 서비스 TTL 로 쓴다 |

### 5.5 트리거 함수 `set_updated_at()`

RPC 가 아니라 트리거 전용 함수다(`returns trigger`, `set search_path = ''`). `before update` 트리거에서 `new.updated_at = now()` 를 넣는다. 실행 권한을 회수하는 구문은 없다(4개 RPC 와 달리 `revoke` 대상이 아니다). 쓰는 트리거: `users_set_updated_at`, `food_trucks_set_updated_at`, `menus_set_updated_at`, `store_sessions_set_updated_at`, `push_subscriptions_set_updated_at`, `nearby_open_subscriptions_set_updated_at`.

---

## 6. 권한·보안

- **RLS**: `public` 의 테이블 10개 모두 `enable row level security` 이고 **정책(policy)은 하나도 없다.** 그래서 `anon`·`authenticated` 키로는 읽고 쓸 수 없다(손님 위치·푸시 주소·refresh token 해시를 공개하지 않는다).
- **서버 접근**: 서버는 `service_role` 키로만 접근한다. `service_role` 은 RLS 를 우회한다.
- **DB 함수 실행 권한**: 4개 RPC 모두 `revoke execute ... from public, anon, authenticated` 후 `grant execute ... to service_role` 이다. `security invoker` 라 호출자(`service_role`) 권한으로 실행된다.
- **검증**: `supabase/tests/`(PGlite, `npm test` 에 포함)가 마이그레이션을 실제로 적용해 위 내용을 확인한다.
  - `privileges.spec.ts`: 모든 `public` 테이블의 RLS, RPC 실행 권한이 `service_role` 에만 있음
  - `constraints.spec.ts`: unique·check·not null·기본값·cascade·set null·updated_at 트리거
  - `open-store-session.spec.ts`, `import-yesterday-menus.spec.ts`, `purge-stale-subscriptions.spec.ts`, `push-deliveries.spec.ts`: DB 함수 동작
  - `migrations-reapply.spec.ts`: 마이그레이션 재적용(멱등)
  - `legacy-reconcile.spec.ts`: 예전(TypeORM) 테이블 위 적용과 20261214 보정([1.4](#14-운영-db-의-예전-typeorm-테이블과의-차이))
