# API 명세서

## 목차


| ID                                                  | Method | Path                                                      | 설명              |
| --------------------------------------------------- | ------ | --------------------------------------------------------- | --------------- |
| [AUTH-1](#auth-1-소셜-로그인)                            | POST   | `/api/v1/auth/social`                                     | 소셜 로그인          |
| [AUTH-2](#auth-2-리프레시-토큰-재발급)                       | POST   | `/api/v1/auth/refresh`                                    | 리프레시 토큰 재발급     |
| [AUTH-3](#auth-3-로그아웃)                              | POST   | `/api/v1/auth/logout`                                     | 로그아웃            |
| [AUTH-4](#auth-4-회원탈퇴)                              | DELETE | `/api/v1/users/me`                                        | 회원탈퇴            |
| [FOOD-TRUCK-1](#food-truck-1-내-푸드트럭-조회)             | GET    | `/api/v1/food-trucks/me`                                  | 내 푸드트럭 조회       |
| [FOOD-TRUCK-2](#food-truck-2-푸드트럭-등록)               | POST   | `/api/v1/food-trucks`                                     | 푸드트럭 등록         |
| [FOOD-TRUCK-3](#food-truck-3-푸드트럭-수정)               | PUT    | `/api/v1/food-trucks/:foodTruckId`                        | 푸드트럭 수정(이름·소개글) |
| [LOCATION-1](#location-1-자주-가는-장소-목록-조회)            | GET    | `/api/v1/food-trucks/:foodTruckId/locations`              | 자주 가는 장소 목록 조회  |
| [LOCATION-2](#location-2-자주-가는-장소-추가)               | POST   | `/api/v1/food-trucks/:foodTruckId/locations`              | 자주 가는 장소 추가     |
| [LOCATION-3](#location-3-자주-가는-장소-삭제)               | DELETE | `/api/v1/food-trucks/:foodTruckId/locations/:locationId`  | 자주 가는 장소 삭제     |
| [LOCATION-4](#location-4-오늘-세션-위치-설정)               | PUT    | `/api/v1/sessions/:sessionId/location`                    | 오늘 세션 위치 설정     |
| [LOCATION-5](#location-5-자주-가는-장소-고정-토글)            | PATCH  | `/api/v1/food-trucks/:foodTruckId/locations/:locationId/favorite` | 자주 가는 장소 고정 토글  |
| [MENU-1](#menu-1-메뉴-목록-조회)                          | GET    | `/api/v1/food-trucks/:foodTruckId/menus`                  | 메뉴 목록 조회        |
| [MENU-2](#menu-2-메뉴-추가)                             | POST   | `/api/v1/food-trucks/:foodTruckId/menus`                  | 메뉴 추가           |
| [MENU-3](#menu-3-메뉴-수정)                             | PUT    | `/api/v1/food-trucks/:foodTruckId/menus/:menuId`          | 메뉴 수정           |
| [MENU-4](#menu-4-메뉴-삭제)                             | DELETE | `/api/v1/food-trucks/:foodTruckId/menus/:menuId`          | 메뉴 삭제           |
| [MENU-5](#menu-5-어제-메뉴-가져오기)                        | POST   | `/api/v1/sessions/:sessionId/menus/import-yesterday`      | 어제 메뉴 가져오기      |
| [MENU-6](#menu-6-메뉴-품절-토글)                          | PUT    | `/api/v1/food-trucks/:foodTruckId/menus/:menuId/sold-out` | 메뉴 품절 토글        |
| [STORE-SESSION-1](#store-session-1-오늘의-세션-조회-혹은-생성) | GET    | `/api/v1/food-trucks/:foodTruckId/sessions/today`         | 오늘의 세션 조회 혹은 생성 |
| [STORE-SESSION-2](#store-session-2-오픈하기)            | POST   | `/api/v1/sessions/:sessionId/open`                        | 오픈하기            |
| [STORE-SESSION-3](#store-session-3-영업종료)            | POST   | `/api/v1/sessions/:sessionId/close`                       | 영업종료            |
| [CUSTOMER-1](#customer-1-내-주변-푸드트럭-목록-조회)           | GET    | `/api/v1/customer/food-trucks/nearby`                     | 내 주변 푸드트럭 목록 조회 |
| [CUSTOMER-2](#customer-2-내-주변-푸드트럭-상세-조회)           | GET    | `/api/v1/customer/food-trucks/:shareSlug`                 | 내 주변 푸드트럭 상세 조회 |
| [NOTIFICATION-1](#notification-1-오픈-알림-구독)          | POST   | `/api/v1/customer/food-trucks/:foodTruckId/subscribe`     | 오픈 알림 구독        |
| [NOTIFICATION-2](#notification-2-주변-트럭-오픈-알림-구독)    | POST   | `/api/v1/customer/notifications/nearby`                   | 주변 트럭 오픈 알림 구독  |
| [NOTIFICATION-3](#notification-3-오픈-알림-구독-해지)       | DELETE | `/api/v1/customer/food-trucks/:foodTruckId/subscribe`     | 오픈 알림 구독 해지     |
| [NOTIFICATION-4](#notification-4-웹-푸시-공개키-조회)       | GET    | `/api/v1/customer/notifications/vapid-public-key`         | 웹 푸시 공개키 조회     |
| [NOTIFICATION-5](#notification-5-주변-트럭-오픈-알림-구독-해지) | DELETE | `/api/v1/customer/notifications/nearby`                   | 주변 트럭 오픈 알림 구독 해지 |
| [HEALTH-1](#health-1-서버-상태-확인)                       | GET    | `/api/v1/health`                                          | 서버 상태 확인         |


---

## 1. 인증 (Auth)

### 인증 공통

- 로그인은 사장님만 한다. 손님 화면 API(`CUSTOMER-*`)는 인증이 필요 없다.
- 인증이 필요한 API는 `Authorization: Bearer <access_token>` 헤더로 호출한다. 스킴 이름 `Bearer`는 대소문자를 구분하지 않는다. 토큰은 쿠키가 아니라 응답 본문으로 내려준다.
- `access_token` 서명 키 `JWT_ACCESS_SECRET`은 32자 이상이어야 하며, 짧으면 서버가 기동하지 않는다.
- `access_token`은 HS256 JWT이고 기본 만료는 **1시간**(`JWT_ACCESS_EXPIRES_IN`)이다. `sub`에는 사용자 id가 문자열로 들어간다.
- `refresh_token`은 JWT가 아닌 무작위 문자열이고 기본 만료는 **14일**(`REFRESH_TOKEN_TTL_DAYS`)이다. 서버는 원문 대신 SHA-256 해시만 저장하며, 사용자당 하나만 유효하다.
- 소셜 로그인(AUTH-1)에는 환경 변수 `KAKAO_CLIENT_ID`·`KAKAO_CLIENT_SECRET`·`GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET`·`OAUTH_REDIRECT_URI`(http·https URL)가 필요하며, 비어 있으면 서버가 기동하지 않는다.
- 로그아웃해도 이미 발급된 `access_token`은 만료될 때까지 유효하다. 로그아웃은 `refresh_token`만 무효화한다.
- 브라우저 호출(CORS)은 환경 변수 `CORS_ORIGINS`(쉼표로 구분한 프론트 출처, 필수)에 있는 출처만 허용한다. 허용 메서드는 `GET`·`POST`·`PUT`·`PATCH`·`DELETE`, 허용 요청 헤더는 `Authorization`·`Content-Type`, 브라우저에 노출하는 응답 헤더는 `Retry-After`·`X-RateLimit-Limit`·`X-RateLimit-Remaining`·`X-RateLimit-Reset` 이며 쿠키(credentials)는 쓰지 않는다.
- Swagger 문서(UI `/api/docs`, JSON `/api/docs-json`, YAML `/api/docs-yaml`, UI 정적 자원 포함)는 환경 변수 `SWAGGER_ENABLED=true`일 때만 열린다. 없거나 `false`면 모든 문서 경로가 404(API prefix 밖이라 공통 에러 형식이 아닌 기본 404 응답)이며, 운영에서는 꺼 둔다. 값은 `true`·`false`만 받고 그 밖의 값이면 서버가 기동하지 않는다.
- 실패 응답은 공통 형식을 따른다. 프론트는 `error.code`로 상황을 구분한다.

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "string"
  }
}
```

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | 요청 값이 형식에 맞지 않음 |
| 401 | `UNAUTHORIZED` | 토큰·인가 코드가 없거나 유효하지 않거나 만료됨 |
| 403 | `FORBIDDEN` | 인증은 됐지만 해당 리소스의 소유자(사장님)가 아님 |
| 404 | `NOT_FOUND` | 대상 리소스가 없음 |
| 409 | `CONFLICT` | 현재 리소스 상태와 충돌함(중복 등) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 |

표에 없는 4xx 는 상태를 유지하고 `code` 는 HTTP 상태 이름(예: 413 `PAYLOAD_TOO_LARGE`)을 쓴다. 5xx 는 모두 500 `INTERNAL_SERVER_ERROR` 로 답한다. 요청 본문 파싱 오류(예: 413)를 뺀 외부 라이브러리 오류(Supabase SDK 등)는 `status` 가 4xx 여도 원문 메시지를 숨기고 500 `INTERNAL_SERVER_ERROR` 로 답한다.

---

### AUTH-1. 소셜 로그인

```
POST /api/v1/auth/social
```

> 인증 불필요
>
> **흐름 (Authorization Code 방식)**
> 1. 프론트가 카카오·구글 인증 페이지로 보낸다.
> 2. 인증 페이지가 프론트 `/login/callback?provider=kakao&code=...` 로 돌려보낸다.
> 3. 프론트가 받은 `code`를 이 API의 `provider_token`으로 넘긴다.
> 4. 백엔드가 `code`를 제공자 토큰으로 교환하고(client secret은 백엔드만 보관), 사용자를 조회·생성한 뒤 자체 JWT를 발급한다.
>
> - `provider_token`은 제공자 access token이 아니라 **OAuth 인가 코드(`code`)** 다. 한 번 쓰면 다시 쓸 수 없다.
> - 토큰 교환에 쓰는 `redirect_uri`는 프론트 `/login/callback` 주소이며, 백엔드 환경 변수로 관리한다.
> - 사용자가 인증 페이지에서 동의하지 않은 경우(`error=access_denied`)는 프론트가 처리하므로 이 API를 호출하지 않는다.
>
> **사용자 처리**
> - 사용자는 (`provider`, 제공자 사용자 식별자)로 구분한다. 카카오는 회원번호(`id`), 구글은 `sub`를 쓴다. 같은 사람이라도 카카오와 구글 계정은 서로 다른 사용자다.
> - 처음 로그인하면 가입시키고 `is_new_user: true`, 이미 가입했으면 기존 사용자로 로그인하고 `is_new_user: false`다. 같은 계정으로 동시에 처음 로그인해도 사용자는 하나만 생기며, 늦은 요청은 `is_new_user: false`를 받는다.
> - 닉네임은 **가입할 때만** 제공자 값으로 저장한다(카카오 `kakao_account.profile.nickname` → `properties.nickname`, 구글 `name`). 값이 없거나 비어 있으면 `"사장님"`을 쓴다. 기존 사용자가 다시 로그인해도 닉네임은 바꾸지 않는다.
> - 로그인할 때마다 새 `refresh_token`을 발급해 저장하므로, 이전에 발급된 `refresh_token`(다른 기기 포함)은 무효가 된다. 이미 발급된 `access_token`은 만료될 때까지 유효하다.

**Request Body**

```json
{
  "provider": "kakao | google",
  "provider_token": "string (OAuth 인가 코드)"
}
```

**Response 200**

```json
{
  "access_token": "string",
  "refresh_token": "string",
  "user": {
    "id": 1,
    "nickname": "string"
  },
  "is_new_user": true
}
```

> `is_new_user`가 `true`면 이번 요청에서 가입된 사용자다. 프론트는 MVP에서 신규·기존 구분 없이 사장님 홈으로 보낸다.

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `provider`가 `kakao`·`google`이 아니거나(대소문자 구분), `provider_token`이 없거나 빈 문자열이거나 문자열이 아니거나 2048자 초과 |
| 401 | `UNAUTHORIZED` | 인가 코드가 유효하지 않거나 이미 사용됨(제공자가 토큰 교환을 4xx로 거절) |
| 500 | `INTERNAL_SERVER_ERROR` | 제공자 장애(5xx)·네트워크 오류·응답 지연(5초 초과)·응답 형식 이상, 제공자 사용자 정보 조회 실패, 서버 OAuth 설정 오류(`invalid_client` 등) |

> 401·500 모두 제공자 응답 원문은 내려주지 않는다.

---

### AUTH-2. 리프레시 토큰 재발급



```
POST /api/v1/auth/refresh
```

> 인증 불필요 (refresh_token으로 검증)
>
> - 기존 refresh_token은 무효화되고 새로운 refresh_token이 발급된다 (rotation).
> - 다른 기기에서 재발급하면 이전 토큰은 만료된다. 즉 이전 기기는 자동 로그아웃된다.

**Request Body**

```json
{
  "refresh_token": "string"
}
```

**Response 200**

```json
{
  "access_token": "string",
  "refresh_token": "string"
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `refresh_token`이 없거나 빈 문자열이거나 문자열이 아니거나 128자 초과 |
| 401 | `UNAUTHORIZED` | refresh_token이 유효하지 않거나 만료됨, 또는 다른 기기 재발급으로 무효화됨 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### AUTH-3. 로그아웃

```
POST /api/v1/auth/logout
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> User의 `refresh_token_hash`를 `NULL`로 만들어 무효화한다.
>
> - 프론트는 이 API가 성공한 **뒤에** 브라우저의 세션을 지운다.
> - 401은 서버 쪽에서 이미 로그아웃된 것과 같아서, 프론트는 실패로 보이지 않고 그대로 로그아웃을 마친다. 따라서 만료·무효 토큰에는 반드시 401 `UNAUTHORIZED`로 답한다.

**Request Body** 없음

**Response 204** No Content

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 (프론트는 로그아웃 완료로 처리) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### AUTH-4. 회원탈퇴

```
DELETE /api/v1/users/me
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> User 행을 **하드 삭제**한다. 복구할 수 없다.
>
> - `refresh_token_hash`도 행과 함께 사라지므로 탈퇴 즉시 refresh token은 무효다(재발급 `AUTH-2` 401).
> - 이미 발급된 `access_token`으로 하는 이후 호출은 사용자가 없어 401 `UNAUTHORIZED`가 된다(재탈퇴·로그아웃 포함).
> - 사장님의 연관 데이터(푸드트럭·장소·세션·메뉴 등)는 FK `ON DELETE CASCADE`로 함께 지워진다. 따라서 `users`를 참조하는 테이블은 모두 `on delete cascade`로 만든다([SEED.md](./SEED.md) `seed:clear`도 이 규칙에 기댄다).
> - 같은 소셜 계정으로 다시 로그인하면 새 사용자로 가입된다(`is_new_user: true`, 새 `id`).
> - 동시 요청 등으로 이미 지워진 경우에도 오류로 보지 않는다.

**Request Body** 없음

**Response 204** No Content

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 (이미 탈퇴한 사용자 포함) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 2. 푸드트럭 (FoodTruck)

### FOOD-TRUCK-1. 내 푸드트럭 조회

```
GET /api/v1/food-trucks/me
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 현재 사장님의 푸드트럭과 **오늘 영업 세션 요약**을 돌려준다.
>
> - 등록한 푸드트럭이 없으면 404 `NOT_FOUND`(프론트는 등록 화면 `FOOD-TRUCK-2`로 보낸다). 다른 사장님의 트럭은 조회되지 않는다.
> - "오늘"은 **KST(Asia/Seoul) 날짜**다. 서버 시간대와 관계없이 KST 자정(UTC 15:00)에 날짜가 바뀐다.
> - 오늘 날짜의 영업 세션이 없으면 `today_session`은 `null`이다(어제 세션은 보지 않는다).
> - `today_session.location_label`은 오늘 영업 위치 이름이며, 아직 위치를 정하지 않았으면 `null`이다.
> - `today_session.menu_count`는 `STORE-SESSION-1`의 `menu_count`와 같은 규칙이다: 세션이 `preparing`이면 트럭의 **판매 중(`is_active: true`) 메뉴** 개수, `open`·`closed`면 오픈 때 저장한 **세션 메뉴 스냅샷**(`session_menus`) 개수. 없으면 0.
> - `share_url`은 `FOOD-TRUCK-2`와 같은 규칙으로 만든다: 프론트 origin(`OAUTH_REDIRECT_URI`의 origin) + `/t/{share_slug}`.
> - `description`은 트럭 소개글이다(`FOOD-TRUCK-2` 등록·`FOOD-TRUCK-3` 수정 때 저장한 값). 없으면 `null`.

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "name": "타코야끼 달인",
  "description": "겉바속촉 타코야끼를 굽습니다.",
  "share_url": "https://app.example.com/t/a1b2c3d4e5",
  "today_session": {
    "status": "preparing | open | closed",
    "location_label": "행복아파트 정문 앞",
    "menu_count": 3
  }
}
```

오늘 세션이 없을 때(소개글도 없는 예):

```json
{
  "id": 1,
  "name": "타코야끼 달인",
  "description": null,
  "share_url": "https://app.example.com/t/a1b2c3d4e5",
  "today_session": null
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 404 | `NOT_FOUND` | 등록한 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### FOOD-TRUCK-2. 푸드트럭 등록

```
POST /api/v1/food-trucks
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - 사장님 1명당 푸드트럭은 **1대**다(`food_trucks.owner_id` unique). 이미 등록했으면 409 `CONFLICT`. 같은 사장님이 동시에 등록해도 하나만 만들어지고 나머지는 409다.
> - `name`은 문자열이며 **앞뒤 공백을 제거한 뒤 1~30자**여야 한다. 제거한 값을 저장하고 응답한다.
> - `description`(소개글)은 **선택**이다. 문자열이면 **앞뒤 공백을 제거한 뒤 0~200자**여야 하고, 제거한 값을 저장한다. 빈 문자열(공백만 포함)·`null`·생략이면 소개글 없음(`null`)으로 저장한다. 숫자·배열 등 문자열이 아닌 값은 400.
> - `share_url`은 손님 공유 페이지 주소로, **프론트 origin + `/t/{share_slug}`** 다. 프론트 origin은 환경 변수 `OAUTH_REDIRECT_URI`(프론트 `/login/callback` 주소)의 origin을 쓴다. 예: `OAUTH_REDIRECT_URI=https://app.example.com/login/callback` → `https://app.example.com/t/a1b2c3d4e5`.
> - `share_slug`는 서버가 만드는 **소문자+숫자 10자** 무작위 값이다(트럭 이름은 쓰지 않는다). 다른 트럭과 겹치면 새 값으로 최대 3번까지 시도하고, 그래도 겹치면 500이다.

**Request Body**

```json
{
  "name": "타코야끼 달인",
  "description": "겉바속촉 타코야끼를 굽습니다."
}
```

**Response 201**

```json
{
  "id": 1,
  "name": "타코야끼 달인",
  "description": "겉바속촉 타코야끼를 굽습니다.",
  "share_url": "https://app.example.com/t/a1b2c3d4e5"
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `name`이 없거나 문자열이 아니거나, 앞뒤 공백 제거 후 빈 문자열이거나 30자 초과. `description`이 문자열·`null`이 아니거나 앞뒤 공백 제거 후 200자 초과 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 409 | `CONFLICT` | 이미 등록한 푸드트럭이 있음 (사장님 1명당 1대) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류, 공유 슬러그 생성 3번 연속 충돌 등) |

---

### FOOD-TRUCK-3. 푸드트럭 수정

```
PUT /api/v1/food-trucks/:foodTruckId
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 내 푸드트럭의 **이름과 소개글**을 바꾼다.
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`(형식 규칙은 `MENU-3`과 같다: `abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(장소·메뉴·세션 API 와 같은 소유자 확인).
> - `name`: 필수. 규칙은 `FOOD-TRUCK-2`와 같다(앞뒤 공백 제거 후 1~30자).
> - `description`: 선택. 규칙은 `FOOD-TRUCK-2`와 같다(문자열이면 앞뒤 공백 제거 후 0~200자, 빈 문자열·`null`이면 `null`로 저장).
> - **PUT 이므로 `description`을 생략하면 소개글을 지운다**(`null`로 저장). 소개글을 그대로 두려면 기존 값을 다시 보낸다.
> - `share_slug`(공유 주소 `share_url`)는 바뀌지 않는다. 본문에 `share_slug`·`owner_id` 등 다른 필드를 보내도 무시한다.
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다.
> - 바꾼 값은 `FOOD-TRUCK-1`, 손님 상세 `CUSTOMER-2`(같은 `share_slug`)에 바로 반영된다. 이미 오픈한 세션의 메뉴 스냅샷과는 관계없다.

**Request Body**

```json
{
  "name": "타코야끼 명인",
  "description": "겉바속촉 타코야끼를 굽습니다."
}
```

**Response 200**

응답 모양은 `FOOD-TRUCK-2`와 같다(`today_session` 없음).

```json
{
  "id": 1,
  "name": "타코야끼 명인",
  "description": "겉바속촉 타코야끼를 굽습니다.",
  "share_url": "https://app.example.com/t/a1b2c3d4e5"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 푸드트럭 id |
| `name` | string | 앞뒤 공백을 제거해 저장한 이름 |
| `description` | string \| null | 앞뒤 공백을 제거해 저장한 소개글. 없으면 `null` |
| `share_url` | string | 손님 공유 페이지 주소. 수정 전과 같다 |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아니거나, `name`·`description`이 `FOOD-TRUCK-2`와 같은 규칙을 벗어남 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 3. 위치 (Location)

### LOCATION-1. 자주 가는 장소 목록 조회

```
GET /api/v1/food-trucks/:foodTruckId/locations
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(LOCATION-1~3·5 공통 소유자 확인).
> - 내 푸드트럭의 장소를 **등록 순**(`id` 오름차순)으로 돌려준다. 없으면 빈 배열 `[]`.
> - `latitude`·`longitude`는 숫자다(DB 에 소수 7자리로 저장된 값).
> - `is_favorite`: 목록 맨 위 고정(별) 여부(boolean). `LOCATION-5`로 바꾼다. 서버 정렬은 고정 여부와 상관없이 등록 순이고, 고정한 장소를 위로 올리는 것은 프론트가 한다.

**Request Body** 없음

**Response 200**

```json
[
  {
    "id": 1,
    "name": "행복아파트 정문",
    "address": "행복아파트 정문 앞",
    "latitude": 37.1234567,
    "longitude": 127.1234567,
    "is_favorite": false
  },
  {
    "id": 2,
    "name": "중앙공원 주차장",
    "address": "중앙공원 주차장 입구",
    "latitude": 37.2345678,
    "longitude": 127.2345678,
    "is_favorite": true
  }
]
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### LOCATION-2. 자주 가는 장소 추가

```
POST /api/v1/food-trucks/:foodTruckId/locations
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(LOCATION-1~3·5 공통 소유자 확인).
> - `name`: 문자열, **앞뒤 공백을 제거한 뒤 1~30자**. 같은 이름의 장소도 추가할 수 있다.
> - `address`: 문자열, **앞뒤 공백을 제거한 뒤 1~100자**.
> - `latitude`: 숫자 -90~90, `longitude`: 숫자 -180~180. 모두 필수이며 문자열(`"37.1"`)은 받지 않는다.
> - 좌표는 소수 7자리로 저장되며(`numeric(10, 7)`), 응답은 **저장된 값**이다(예: `37.123456789` → `37.1234568`).
> - 앞뒤 공백을 제거한 `name`·`address`를 저장하고 응답한다.
> - 새 장소는 고정하지 않은 상태(`is_favorite: false`)로 만들어진다. 본문에 `is_favorite`를 보내도 무시한다(고정은 `LOCATION-5`).
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다.

**Request Body**

```json
{
  "name": "행복아파트 정문",
  "address": "행복아파트 정문 앞",
  "latitude": 37.1234567,
  "longitude": 127.1234567
}
```

**Response 201**

```json
{
  "id": 1,
  "name": "행복아파트 정문",
  "address": "행복아파트 정문 앞",
  "latitude": 37.1234567,
  "longitude": 127.1234567,
  "is_favorite": false
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### LOCATION-3. 자주 가는 장소 삭제

```
DELETE /api/v1/food-trucks/:foodTruckId/locations/:locationId
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`·`:locationId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(LOCATION-1~3·5 공통 소유자 확인).
> - 장소가 없거나 **그 트럭의 장소가 아니면** 404 `NOT_FOUND`.
> - 이 장소를 쓰던 영업 세션은 `location_id`만 비워지고(`on delete set null`), 세션의 `location_label`·좌표는 남는다.

**Request Body** 없음

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`·`:locationId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없거나, 그 트럭의 장소가 아니거나 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### LOCATION-4. 오늘 세션 위치 설정

```
PUT /api/v1/sessions/:sessionId/location
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:sessionId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 세션이 없으면 404 `NOT_FOUND`, 있지만 내 트럭의 세션이 아니면 403 `FORBIDDEN`(세션 경로 API 공통 소유자 확인).
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다. 정의되지 않은 필드는 무시한다.
> - `preparing`·`open` 세션만 바꿀 수 있다(영업 중 이동 가능). `closed` 세션이면 409 `CONFLICT`.
> - `location_id`를 주면 **그 세션 트럭의 장소**여야 한다. 장소가 없거나 다른 트럭의 장소면 404 `NOT_FOUND`. 생략하거나 `null`이면 지정 장소 없이 직접 입력한 위치로 저장한다(`location_id = null`).
> - 좌표·이름은 **본문 값**을 저장한다. `location_id`의 장소 값으로 덮지 않는다.
> - 좌표는 소수 7자리로 저장되며(`numeric(10, 7)`), 응답은 **저장된 값**이다(예: `37.123456789` → `37.1234568`).
> - `open_time`·`close_time`: 선택. 생략하면 기존 값을 유지하고, `null`이면 비운다. 둘 사이 순서는 검사하지 않는다(자정을 넘는 영업, 예: `18:00`~`02:00` 가능).
> - 동시 요청: 세션을 확인한 뒤 다른 요청이 먼저 영업을 종료해 갱신된 행이 없으면 409 `CONFLICT`(값은 바꾸지 않는다). 확인한 뒤 장소가 지워졌으면 404 `NOT_FOUND`.

**Request Body**

```json
{
  "location_id": 1,
  "latitude": 37.1234567,
  "longitude": 127.1234567,
  "location_label": "행복아파트 정문 앞",
  "open_time": "11:00",
  "close_time": "20:00"
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `location_id` | integer \| null | 선택 | 자주 가는 장소 id(양의 정수). 그 트럭의 장소여야 함. 생략·`null`이면 지정 장소 없음 |
| `latitude` | number | 필수 | 위도 -90~90. 문자열(`"37.1"`)은 받지 않음 |
| `longitude` | number | 필수 | 경도 -180~180. 문자열은 받지 않음 |
| `location_label` | string | 필수 | 영업 위치 이름. **앞뒤 공백을 제거한 뒤 1~100자** |
| `open_time` | string \| null | 선택 | 영업 시작 시간 `HH:mm`(`00:00`~`23:59`, `^([01]\d\|2[0-3]):[0-5]\d$`). `24:00`·`9:00`·`12:60`은 400. 생략하면 유지, `null`이면 비움 |
| `close_time` | string \| null | 선택 | 영업 종료 시간. 형식·생략·`null` 규칙은 `open_time`과 같음 |

**Response 200**

```json
{
  "session_id": 1,
  "location_label": "행복아파트 정문 앞",
  "latitude": 37.1234567,
  "longitude": 127.1234567,
  "open_time": "11:00",
  "close_time": "20:00"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `session_id` | integer | 영업 세션 id |
| `location_label` | string | 앞뒤 공백을 제거해 저장한 영업 위치 이름 |
| `latitude` | number | 저장된 위도(소수 7자리) |
| `longitude` | number | 저장된 경도(소수 7자리) |
| `open_time` | string \| null | 저장된 영업 시작 시간(`HH:mm`). 정하지 않았으면 `null` |
| `close_time` | string \| null | 저장된 영업 종료 시간(`HH:mm`). 정하지 않았으면 `null` |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:sessionId`가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님 트럭의 세션 (`내 영업 세션이 아닙니다.`) |
| 404 | `NOT_FOUND` | 세션이 없음(`영업 세션을 찾을 수 없습니다.`), 또는 `location_id`의 장소가 없거나 그 트럭의 장소가 아님(`장소를 찾을 수 없습니다.`) |
| 409 | `CONFLICT` | 영업이 종료된(`closed`) 세션이거나, 확인한 뒤 다른 요청이 먼저 영업을 종료함 (`영업이 종료된 세션은 위치를 바꿀 수 없습니다.`) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### LOCATION-5. 자주 가는 장소 고정 토글

```
PATCH /api/v1/food-trucks/:foodTruckId/locations/:locationId/favorite
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 자주 가는 장소를 목록 맨 위에 고정(별)하거나 해제한다. 고정 여부만 바꾸고 이름·주소·좌표는 그대로 둔다.
>
> - `:foodTruckId`·`:locationId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(LOCATION-1~3·5 공통 소유자 확인).
> - 장소가 없거나 **그 트럭의 장소가 아니면** 404 `NOT_FOUND`(`장소를 찾을 수 없습니다.`, LOCATION-3과 같음).
> - `is_favorite`: 필수 boolean. 반전(toggle)이 아니라 **보낸 값으로 설정**한다. 문자열(`"true"`)·숫자(`1`)·`null`·누락은 400.
> - 같은 값으로 다시 보내도 200 이고 값은 그대로다(멱등).
> - 고정 개수에는 제한이 없다. 목록(`LOCATION-1`) 정렬은 바뀌지 않는다(등록 순).
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다. 정의되지 않은 필드는 무시한다.

**Request Body**

```json
{
  "is_favorite": true
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `is_favorite` | boolean | 필수 | `true`면 고정, `false`면 고정 해제 |

**Response 200** (바뀐 장소 전체, `LOCATION-1` 항목과 같은 모양)

```json
{
  "id": 1,
  "name": "행복아파트 정문",
  "address": "행복아파트 정문 앞",
  "latitude": 37.1234567,
  "longitude": 127.1234567,
  "is_favorite": true
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 장소 id |
| `name` | string | 장소 이름 |
| `address` | string | 주소 |
| `latitude` | number | 저장된 위도(소수 7자리) |
| `longitude` | number | 저장된 경도(소수 7자리) |
| `is_favorite` | boolean | 바뀐 고정 여부 |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`·`:locationId`가 양의 정수가 아니거나, `is_favorite`가 없거나 boolean 이 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없거나, 그 트럭의 장소가 아니거나 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 4. 메뉴 (Menu)

### MENU-1. 메뉴 목록 조회

```
GET /api/v1/food-trucks/:foodTruckId/menus
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4 공통 소유자 확인).
> - 내 푸드트럭의 메뉴를 **판매 중지(`is_active: false`)한 메뉴까지** **등록 순**(`id` 오름차순)으로 돌려준다. 없으면 빈 배열 `[]`.
> - `is_sold_out`은 저장하지 않고 계산한다: 품절로 바꾼 날(`sold_out_date`)이 **오늘(KST, Asia/Seoul)** 이면 `true`, 아니면 `false`. 날이 바뀌면(KST 00:00) 품절이 저절로 풀린다.

**Request Body** 없음

**Response 200**

```json
[
  {
    "id": 1,
    "name": "타코야끼 8알",
    "price": 5000,
    "is_sold_out": false,
    "is_active": true
  },
  {
    "id": 2,
    "name": "타코야끼 12알",
    "price": 7000,
    "is_sold_out": false,
    "is_active": true
  }
]
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### MENU-2. 메뉴 추가

```
POST /api/v1/food-trucks/:foodTruckId/menus
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4 공통 소유자 확인).
> - `name`: 문자열, **앞뒤 공백을 제거한 뒤 1~30자**. 같은 이름의 메뉴도 추가할 수 있다.
> - `price`: **0~10,000,000 정수**(원). 문자열(`"5000"`)·소수(`1.5`)·음수는 400.
> - 새 메뉴는 `is_sold_out: false`, `is_active: true`다.
> - 앞뒤 공백을 제거한 `name`을 저장하고 응답한다.
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다.

**Request Body**

```json
{
  "name": "새 메뉴",
  "price": 5000
}
```

**Response 201**

```json
{
  "id": 3,
  "name": "새 메뉴",
  "price": 5000,
  "is_sold_out": false,
  "is_active": true
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### MENU-3. 메뉴 수정

```
PUT /api/v1/food-trucks/:foodTruckId/menus/:menuId
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`·`:menuId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4 공통 소유자 확인).
> - 메뉴가 없거나 **그 트럭의 메뉴가 아니면** 404 `NOT_FOUND`.
> - `name`·`price`: 필수, 규칙은 MENU-2와 같다.
> - `is_sold_out`: 필수 boolean. `true`면 `sold_out_date = 오늘(KST)`, `false`면 `sold_out_date = null`로 저장한다.
> - `is_active`: **선택** boolean(판매 중지는 `false`). 보내지 않으면 기존 값을 그대로 둔다. `null`·문자열은 400.
> - 응답은 수정된 메뉴이며 `is_sold_out`은 MENU-1과 같은 방법으로 계산한다.
> - 본문 검증(400)은 소유자 확인(403·404)보다 먼저 한다.

**Request Body**

```json
{
  "name": "타코야끼 8알",
  "price": 5500,
  "is_sold_out": true,
  "is_active": true
}
```

**Response 200**

```json
{
  "id": 1,
  "name": "타코야끼 8알",
  "price": 5500,
  "is_sold_out": true,
  "is_active": true
}
```

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`·`:menuId`가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### MENU-4. 메뉴 삭제

```
DELETE /api/v1/food-trucks/:foodTruckId/menus/:menuId
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:foodTruckId`·`:menuId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4 공통 소유자 확인).
> - 메뉴가 없거나 **그 트럭의 메뉴가 아니면** 404 `NOT_FOUND`.
> - 메뉴를 실제로 지운다(판매만 멈추려면 MENU-3에서 `is_active: false`). 지난 영업 세션의 메뉴 스냅샷(`session_menus`)은 `menu_id`만 비워지고(`on delete set null`) 이름·가격은 남는다.

**Request Body** 없음

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`·`:menuId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### MENU-5. 어제 메뉴 가져오기

```
POST /api/v1/sessions/:sessionId/menus/import-yesterday
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 어제 영업 세션에서 판 메뉴를 트럭 메뉴로 되살린다. 날짜는 모두 **KST(Asia/Seoul)** 기준이다.
>
> - `:sessionId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 세션이 없으면 404 `NOT_FOUND`, 있지만 내 트럭의 세션이 아니면 403 `FORBIDDEN`(세션 경로 API 공통 소유자 확인). 이때 아무것도 바꾸지 않는다.
> - 본문은 받지 않는다(보내도 무시한다).
> - 세션이 **준비 중(`preparing`)**일 때만 부를 수 있다. 오픈(`open`)·종료(`closed`)한 세션이면 409 `CONFLICT`(`준비 중인 세션에만 어제 메뉴를 가져올 수 있습니다.`).
> - "어제"는 **그 세션의 `session_date` 하루 전 날짜의 같은 트럭 세션**이다(월·연 경계 포함, 예: `2027-01-01` 세션의 어제는 `2026-12-31`). 그 세션이 없거나, 있어도 오픈하지 않아 메뉴 스냅샷(`session_menus`)이 비어 있으면 아무것도 바꾸지 않고 `{ "imported_count": 0, "menus": [] }`를 돌려준다.
> - 어제 스냅샷(`session_menus`, id 순)마다:
>   - `menu_id`가 그 트럭의 메뉴면 **되살린다**: 판매 중이 아니면 `is_active = true`로 바꾸고, 이미 판매 중이면 그대로 둔다. 이름·가격·품절 날짜는 **현재 메뉴 값을 그대로** 둔다(스냅샷 값으로 덮지 않는다).
>   - `menu_id`가 `null`(원본 메뉴가 삭제됨)이거나 그 트럭의 메뉴에서 찾을 수 없으면 **새로 만든다**: 스냅샷의 이름·가격으로 판매 중·품절 아님 메뉴를 만들고, 어제 스냅샷의 `menu_id`를 새 메뉴 id로 바꿔 잇는다.
>   - 같은 `menu_id`가 스냅샷에 여러 번 있으면 한 번만 처리한다.
>   - 어제 스냅샷에 없는 메뉴(예: 어제 판매하지 않은 비활성 메뉴)는 바꾸지 않는다.
> - **멱등**: 다시 불러도 결과가 같다. 새로 만든 메뉴는 어제 스냅샷에 이어져 있으므로 다음 호출에서는 되살림 대상이 되고, 다시 만들지 않는다.
> - `imported_count`는 처리한 메뉴 수(같은 메뉴를 가리키는 스냅샷은 하나로 셈)이고 `menus`의 길이와 같다. `menus`는 처리한 메뉴(되살린 것·이미 판매 중이던 것·새로 만든 것)를 **메뉴 id 오름차순**으로 담는다. `id`는 메뉴 id(`MENU-1`의 `id`)다.
> - `is_sold_out`은 MENU-1과 같은 방법(`sold_out_date == 오늘(KST)`)으로 계산한다.
> - 가져온 뒤 `STORE-SESSION-1`(준비 중 세션)의 `menus`·`menu_count`에 바로 반영된다(판매 중 메뉴 기준).
> - **DB 함수(트랜잭션) 하나로 처리한다**: 되살리기·생성·스냅샷 잇기를 DB 함수(`import_yesterday_menus`) 한 번으로 처리한다. 중간에 실패하면 전부 되돌아가고 500을 돌려준다(오류 원문은 내보내지 않는다). 다시 부르면 처음부터 다시 처리한다.
>   - 함수는 대상 세션 행을 잠그므로 같은 세션에 대한 가져오기·오픈은 차례로 처리된다. 동시에 두 번 불러도 지워진 메뉴는 한 벌만 만들어진다.
>   - 한계: 같은 메뉴를 동시에 삭제(MENU-4)하는 드문 경우 DB 가 교착을 감지해 한쪽이 500 이 될 수 있다. 다시 부르면 된다(트랜잭션이라 데이터는 깨지지 않는다).
>   - `preparing`을 확인한 뒤 다른 요청이 먼저 오픈했으면 함수가 거절하고 409 `CONFLICT`(같은 메시지)를 돌려준다(메뉴를 바꾸지 않는다).

**Request Body** 없음

**Response 200**

```json
{
  "imported_count": 3,
  "menus": [
    { "id": 1, "name": "타코야끼 8알", "price": 5000, "is_sold_out": false },
    { "id": 2, "name": "타코야끼 12알", "price": 7000, "is_sold_out": false },
    { "id": 3, "name": "치즈 타코야끼", "price": 6000, "is_sold_out": false }
  ]
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `imported_count` | integer | 처리한 메뉴 수(`menus`의 길이). 어제 세션이 없거나 스냅샷이 비면 `0` |
| `menus` | array | `{ id, name, price, is_sold_out }` 목록. 메뉴 id 오름차순 |
| `menus[].id` | integer | 메뉴 id. 새로 만든 메뉴는 새 id |
| `menus[].name` | string | 메뉴 이름. 되살린 메뉴는 현재 이름, 새로 만든 메뉴는 어제 스냅샷 이름 |
| `menus[].price` | integer | 가격(원). 이름과 같은 규칙 |
| `menus[].is_sold_out` | boolean | 오늘(KST) 품절인지 |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:sessionId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님 트럭의 세션 (`내 영업 세션이 아닙니다.`) |
| 404 | `NOT_FOUND` | 세션이 없음 (`영업 세션을 찾을 수 없습니다.`) |
| 409 | `CONFLICT` | 준비 중이 아닌(오픈·종료한) 세션 (`준비 중인 세션에만 어제 메뉴를 가져올 수 있습니다.`) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등). DB 함수(트랜잭션) 하나로 처리하므로 바뀐 것이 없고, 다시 부르면 처음부터 처리됨 |

---

### MENU-6. 메뉴 품절 토글

```
PUT /api/v1/food-trucks/:foodTruckId/menus/:menuId/sold-out
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 품절 상태만 반전시킨다. 날짜는 모두 **KST(Asia/Seoul) 기준 오늘**이다.
>
> - `:foodTruckId`·`:menuId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4와 같은 소유자 확인).
> - 메뉴가 없거나 **그 트럭의 메뉴가 아니면** 404 `NOT_FOUND`.
> - 토글 규칙 (`is_sold_out = (sold_out_date == 오늘)`, MENU-1과 같은 계산):
>   - 오늘 품절(`sold_out_date == 오늘`)이면 품절 해제: `is_sold_out = false`, `sold_out_date = null`
>   - 그 밖(`sold_out_date`가 null이거나 **어제 이전 날짜**)이면 품절로 변경: `is_sold_out = true`, `sold_out_date = 오늘`. 어제 품절로 바꾼 메뉴는 오늘은 품절이 아니므로 해제가 아니라 품절이 된다.
> - 동시 요청: 메뉴를 읽은 뒤 `sold_out_date`가 **읽은 값과 같을 때만** 갱신한다. 그 사이 다른 요청이 품절 상태를 먼저 바꿨거나 메뉴가 지워져 갱신된 행이 없으면 409 `CONFLICT`(값은 바꾸지 않는다). 다시 요청하면 된다.
> - 본문은 받지 않는다(보내도 무시한다).

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "name": "타코야끼 8알",
  "is_sold_out": true,
  "sold_out_date": "2026-09-09"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 메뉴 id |
| `name` | string | 메뉴 이름 |
| `is_sold_out` | boolean | 토글 후 오늘(KST) 품절인지 |
| `sold_out_date` | string \| null | 품절로 바꾼 날(KST, `YYYY-MM-DD`). 품절이면 오늘, 해제면 `null` |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`·`:menuId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음 |
| 409 | `CONFLICT` | 메뉴를 읽은 뒤 다른 요청이 품절 상태를 먼저 바꿨거나 메뉴가 지워짐 (다시 시도) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 5. 영업 세션 (Store Session)

### STORE-SESSION-1. 오늘의 세션 조회 혹은 생성

```
GET /api/v1/food-trucks/:foodTruckId/sessions/today
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 오늘 세션이 있으면 조회하고, 없으면 생성해서 반환한다.
>
> - `:foodTruckId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 푸드트럭이 없으면 404 `NOT_FOUND`, 있지만 내 트럭이 아니면 403 `FORBIDDEN`(MENU-1~4와 같은 소유자 확인). 이때 세션을 만들지 않는다.
> - "오늘"은 **KST(Asia/Seoul) 날짜**다. 서버 시간대와 관계없이 KST 자정(UTC 15:00)에 날짜가 바뀐다. 날짜가 바뀌면 새 세션을 만들고, 지난 세션은 그대로 남는다.
> - 트럭마다 하루에 세션은 하나다(`(food_truck_id, session_date)` unique). 오늘 세션이 없으면 `status: "preparing"`, 위치 없음(`location_label: null`)으로 만든다. 같은 날 다시 부르면 같은 세션(같은 `id`)을 돌려준다.
> - 동시에 여러 번 불러 생성이 겹치면(unique 위반) 먼저 만들어진 세션을 다시 조회해 돌려준다. 모두 같은 `id`를 받는다.
> - `menus` 규칙 (모두 `id` 오름차순):
>   - `preparing`: 트럭의 **판매 중(`is_active: true`) 메뉴**. `id`는 메뉴 id(`MENU-1`의 `id`). 판매를 멈춘 메뉴는 빠지고, 품절 여부와는 관계없다.
>   - `open`·`closed`: 오픈 때 저장한 **세션 메뉴 스냅샷**(`session_menus`). `id`는 세션 메뉴 id다. 원본 메뉴를 고치거나 지워도 그날 저장한 이름이 남는다.
> - `menu_count`는 `menus`의 개수다. `FOOD-TRUCK-1`의 `today_session.menu_count`도 같은 규칙이다.
> - `date`는 세션 날짜(KST, `YYYY-MM-DD`)다.
> - `open_time`·`close_time`은 `LOCATION-4`로 저장한 영업 시간이다. `LOCATION-4` 응답과 같은 `HH:mm` 형식이고, 정하지 않았으면 `null`(새로 만든 세션은 둘 다 `null`).

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "date": "2026-09-08",
  "status": "preparing",
  "location_label": "행복아파트 정문 앞",
  "open_time": "11:00",
  "close_time": "20:00",
  "menu_count": 3,
  "menus": [
    { "id": 1, "name": "타코야끼 8알" },
    { "id": 2, "name": "타코야끼 12알" },
    { "id": 3, "name": "치즈 타코야끼" }
  ]
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 영업 세션 id |
| `date` | string | 세션 날짜(KST, `YYYY-MM-DD`) |
| `status` | string | `preparing` \| `open` \| `closed`. 새로 만든 세션은 `preparing` |
| `location_label` | string \| null | 영업 위치 이름. 아직 정하지 않았으면 `null` |
| `open_time` | string \| null | 영업 시작 시간(`HH:mm`). 정하지 않았으면 `null` |
| `close_time` | string \| null | 영업 종료 시간(`HH:mm`). 정하지 않았으면 `null` |
| `menu_count` | integer | `menus`의 개수 |
| `menus` | array | `{ id, name }` 목록. `preparing`이면 판매 중 메뉴(메뉴 id), `open`·`closed`면 세션 메뉴 스냅샷(세션 메뉴 id). `id` 오름차순 |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님의 푸드트럭 |
| 404 | `NOT_FOUND` | 푸드트럭이 없음 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### STORE-SESSION-2. 오픈하기

```
POST /api/v1/sessions/:sessionId/open
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> 위치와 메뉴가 모두 설정된 오늘 세션만 오픈할 수 있다.
>
> - `:sessionId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 세션이 없으면 404 `NOT_FOUND`, 있지만 내 트럭의 세션이 아니면 403 `FORBIDDEN`(세션 경로 API 공통 소유자 확인). 이때 아무것도 바꾸지 않는다.
> - 본문은 받지 않는다(보내도 무시한다).
> - 오픈 조건 (아래 순서로 보고, 하나라도 어긋나면 409 `CONFLICT`. 메시지가 조건마다 다르다):
>   1. 상태가 `preparing`이다. 이미 오픈(`open`)했거나 종료(`closed`)한 세션은 다시 열 수 없다.
>   2. 세션 날짜가 **오늘(KST)**이다. 지난 날짜의 세션은 오픈할 수 없다.
>   3. 위치(좌표)가 설정되어 있다(`LOCATION-4`).
>   4. 트럭에 **판매 중(`is_active: true`) 메뉴**가 1개 이상 있다. 품절 여부와는 관계없다.
> - 오픈하면 `status = open`, `opened_at = 지금`이 되고, 그 순간의 판매 중 메뉴 이름·가격을 **세션 메뉴 스냅샷**(`session_menus`)으로 저장한다(품절 메뉴 포함, 판매를 멈춘 메뉴 제외). 이후 `STORE-SESSION-1`의 `menus`·`menu_count`와 `FOOD-TRUCK-1`의 `today_session.menu_count`는 이 스냅샷 기준이며, 오픈 뒤 메뉴를 추가·수정·삭제해도 바뀌지 않는다.
> - 상태 변경과 스냅샷 저장은 **DB 함수(트랜잭션) 하나로 처리한다**(`open_store_session`). 함수는 세션 행을 잠그고 상태가 아직 `preparing`일 때만 바꾼다. 확인한 뒤 다른 요청이 먼저 오픈했으면 409 `CONFLICT`(메뉴를 저장하지 않는다), 그 사이 판매 중 메뉴가 없어졌으면 409 `CONFLICT`(`판매 중인 메뉴를 1개 이상 등록해 주세요.`).
> - 중간에 실패하면 상태·스냅샷이 모두 되돌아가고(`preparing`·`opened_at = null` 그대로) 500을 돌려준다. 다시 요청하면 된다.
> - 스냅샷은 항상 한 벌이다: 오픈할 때 그 세션에 남은 스냅샷을 먼저 지우고 새로 저장한다(같은 트랜잭션).
> - `share_url`은 `FOOD-TRUCK-1`·`FOOD-TRUCK-2`와 같은 규칙으로 만든다: 프론트 origin(`OAUTH_REDIRECT_URI`의 origin) + `/t/{share_slug}`.
> - 오픈이 성공하면 그 트럭 구독자와 주변 구독자에게 웹 푸시 오픈 알림을 보낸다(응답은 발송을 기다리지 않는다. 규칙은 [7장](#7-알림-notification)).

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "status": "open",
  "opened_at": "2026-09-05T02:00:00.000Z",
  "share_url": "https://app.example.com/t/a1b2c3d4e5"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 영업 세션 id |
| `status` | string | 항상 `open` |
| `opened_at` | string | 오픈 시각(ISO 8601, UTC) |
| `share_url` | string | 손님 공유 페이지 주소. 프론트 origin + `/t/{share_slug}` |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:sessionId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님 트럭의 세션 (`내 영업 세션이 아닙니다.`) |
| 404 | `NOT_FOUND` | 세션이 없음 (`영업 세션을 찾을 수 없습니다.`) |
| 409 | `CONFLICT` | 이미 오픈·종료한 세션이거나 확인한 뒤 다른 요청이 먼저 오픈함(`이미 오픈했거나 영업이 종료된 세션입니다.`), 오늘 세션이 아님(`오늘 영업 세션만 오픈할 수 있습니다.`), 위치 미설정(`영업 위치를 먼저 설정해 주세요.`), 판매 중 메뉴 없음(`판매 중인 메뉴를 1개 이상 등록해 주세요.`) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등). DB 함수(트랜잭션) 하나로 처리하므로 오픈되지 않은 상태 그대로 |

---

### STORE-SESSION-3. 영업종료

```
POST /api/v1/sessions/:sessionId/close
```

> 인증 필요 (`Authorization: Bearer <access_token>`)
>
> - `:sessionId`는 양의 정수다. 아니면 400 `BAD_REQUEST`. `0`으로 시작하지 않는 10진 숫자만 받는다(`abc`·`0`·`01`·`1e3`·`+1`·`1.0`·앞뒤 공백은 400).
> - 세션이 없으면 404 `NOT_FOUND`, 있지만 내 트럭의 세션이 아니면 403 `FORBIDDEN`(세션 경로 API 공통 소유자 확인). 이때 아무것도 바꾸지 않는다.
> - 본문은 받지 않는다(보내도 무시한다).
> - `open` 세션만 종료할 수 있다. 오늘이 아닌 **지난 날짜의 `open` 세션도 닫을 수 있다**(종료를 잊은 세션 정리).
>   - `preparing`이면 409 `CONFLICT`(`아직 오픈하지 않은 세션입니다.`), `closed`면 409 `CONFLICT`(`이미 영업이 종료된 세션입니다.`).
> - 종료하면 `status = closed`, `closed_at = 지금`이 된다. 다시 열 수 없고, 위치도 바꿀 수 없다(`LOCATION-4` 409). 세션 메뉴 스냅샷은 그대로 남는다.
> - 동시 요청: 상태가 아직 `open`일 때만 바꾼다. 확인한 뒤 다른 요청이 먼저 종료해 갱신된 행이 없으면 409 `CONFLICT`(`이미 영업이 종료된 세션입니다.`).

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "status": "closed"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 영업 세션 id |
| `status` | string | 항상 `closed` |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:sessionId`가 양의 정수가 아님 |
| 401 | `UNAUTHORIZED` | access_token이 없거나 만료·무효 |
| 403 | `FORBIDDEN` | 다른 사장님 트럭의 세션 (`내 영업 세션이 아닙니다.`) |
| 404 | `NOT_FOUND` | 세션이 없음 (`영업 세션을 찾을 수 없습니다.`) |
| 409 | `CONFLICT` | 아직 오픈하지 않은 세션(`아직 오픈하지 않은 세션입니다.`), 이미 종료된 세션이거나 확인한 뒤 다른 요청이 먼저 종료함(`이미 영업이 종료된 세션입니다.`) |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 6. 손님 화면 (Customer)

> **요청 수 제한**: 손님 API(`CUSTOMER-1`·`CUSTOMER-2`)는 인증 없는 공개 API 라 **IP 당 1분 60회**(환경 변수 `CUSTOMER_RATE_LIMIT_PER_MINUTE`, 기본 60)로 제한한다.
>
> - 두 API 를 **합산**해 센다(같은 IP 의 목록·상세 호출이 한 바구니). 실패 응답(400·404)도 센다.
> - 넘으면 1분 동안 `429` `TOO_MANY_REQUESTS`(`{ "error": { "code": "TOO_MANY_REQUESTS", "message": "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." } }`)로 답하고, `Retry-After` 헤더에 다시 요청할 수 있을 때까지 남은 초를 담는다.
> - 통과한 응답에는 `X-RateLimit-Limit`(제한 수)·`X-RateLimit-Remaining`(남은 수)·`X-RateLimit-Reset`(창이 끝날 때까지 남은 초) 헤더가 붙는다.
> - IP 는 프록시(배포 환경) 뒤에서 `X-Forwarded-For` 중 믿는 프록시 수(`TRUST_PROXY_HOPS`, 기본 1)만큼 오른쪽에서 건너뛴 주소다. 손님이 덧붙인 왼쪽 주소는 쓰지 않는다. 프록시 없이 띄우면 `TRUST_PROXY_HOPS=0`으로 둔다(1이면 손님이 보낸 `X-Forwarded-For`를 믿게 된다). 실제 프록시 수보다 크게 잡으면 손님이 `X-Forwarded-For`를 꾸며 제한을 피할 수 있다.
> - IPv6 는 주소 하나가 아니라 `/64` 대역 단위로 센다(throttler 기본 동작).
> - 서버 메모리에 센다(서버 한 대 기준). 같은 공인 IP 를 쓰는 손님 여럿은 함께 센다. 사장님 API·헬스 체크는 제한하지 않는다.

### CUSTOMER-1. 내 주변 푸드트럭 목록 조회

```
GET /api/v1/customer/food-trucks/nearby
```

> 인증 불필요 (`Authorization` 헤더를 보지 않는다. 보내도 무시)
>
> - 대상: **오늘(KST) 세션**이 있고, 그 세션의 `status`가 `preparing`·`open`이며, 위치(좌표)가 설정된(`LOCATION-4`) 트럭. `closed` 세션, 지난 날짜 세션, 위치를 정하지 않은 세션은 나오지 않는다. "오늘"은 `STORE-SESSION-1`과 같이 KST 날짜다(KST 자정 = UTC 15:00에 바뀐다).
> - 거리: 요청 위치(`lat`, `lng`)와 세션 좌표 사이의 하버사인(대원) 거리, 지구 반지름 6,371,008.8m. `distance_m`은 반올림한 정수(m)다. 거리가 `radius` **이하**인 트럭만 넣는다(경계 포함).
> - 정렬: `distance_m` 오름차순, 같으면 트럭 `id` 오름차순.
> - 반경 안 트럭이 200개를 넘으면 가까운 200개만 `food_trucks`에 담는다.
> - `total`은 **반경 안 트럭 전체 수**, `open_count`는 그중 `status`가 `open`인 수다. 200개 이하면 `total`은 `food_trucks`의 개수와 같고, 넘으면 `food_trucks`(200개)보다 크다. 주변에 없으면 `{ "total": 0, "open_count": 0, "food_trucks": [] }`.
> - 서버는 먼저 요청 위치 둘레의 위·경도 검색 상자로 후보 세션을 최대 999개 고른 뒤 거리로 거른다. 검색 상자 안 후보가 999개를 넘으면 일부(반경 안 트럭 포함)가 빠질 수 있다(서버 경고 로그를 남긴다).
> - 응답에는 사장님 정보·세션 id를 넣지 않는다. `id`는 푸드트럭 id다.

**Query Parameter**


| 이름       | 필수  | 설명                |
| -------- | --- | ----------------- |
| `lat`    | O   | 현재 위도. `-90`~`90`의 10진수(예: `37.5`) |
| `lng`    | O   | 현재 경도. `-180`~`180`의 10진수(예: `127.5`) |
| `radius` | X   | 반경(m). `100`~`5000`의 정수, 기본값 `1000` |

- `lat`·`lng`는 부호(`-`)와 소수점만 쓰는 10진수다. 빈 값·공백·문자·`NaN`·`Infinity`·지수 표기(`1e3`)·`+` 부호·여러 번 보낸 값은 400.
- `37.`·`.5`처럼 소수점 앞이나 뒤에 숫자가 없으면 400.
- `radius`는 10진 정수만 받는다(`1000.5`·`1000.0`은 400).
- 정의하지 않은 쿼리 파라미터는 무시한다.


**Response 200**

```json
{
  "total": 2,
  "open_count": 1,
  "food_trucks": [
    {
      "id": 1,
      "share_slug": "takoyaki-dalin",
      "name": "타코야끼 달인",
      "status": "preparing",
      "location_label": "행복아파트 정문 앞",
      "open_time": "16:00",
      "close_time": "21:00",
      "distance_m": 120,
      "latitude": 37.1234567,
      "longitude": 127.1234567
    },
    {
      "id": 2,
      "share_slug": "street-tteokbokki",
      "name": "길거리 떡볶이",
      "status": "open",
      "location_label": "중앙공원 주차장 입구",
      "open_time": "15:00",
      "close_time": "20:00",
      "distance_m": 280,
      "latitude": 37.2345678,
      "longitude": 127.2345678
    }
  ]
}
```

> `share_slug`는 트럭마다 고유한 공유 식별자다. 목록에서 트럭을 누르면 이 값으로 [CUSTOMER-2](#customer-2-내-주변-푸드트럭-상세-조회) `GET /api/v1/customer/food-trucks/:shareSlug`를 호출하거나 공유 페이지 `/t/:slug`로 이동한다.

| 필드 | 타입 | 설명 |
|---|---|---|
| `total` | integer | 반경 안 트럭 전체 수(200개를 넘으면 `food_trucks` 개수보다 큼) |
| `open_count` | integer | 반경 안 트럭 전체 중 `status`가 `open`인 수 |
| `food_trucks` | array | 반경 안의 트럭. `distance_m` 오름차순(같으면 `id` 오름차순). 200개를 넘으면 가까운 200개만 |
| `food_trucks[].id` | integer | 푸드트럭 id |
| `food_trucks[].share_slug` | string | 트럭의 공유 식별자 |
| `food_trucks[].name` | string | 푸드트럭 이름 |
| `food_trucks[].status` | string | 오늘 영업 상태. `preparing` \| `open` |
| `food_trucks[].location_label` | string \| null | 영업 위치 이름 |
| `food_trucks[].open_time` | string \| null | 영업 시작 시간(`HH:mm`). 정하지 않았으면 `null` |
| `food_trucks[].close_time` | string \| null | 영업 종료 시간(`HH:mm`). 정하지 않았으면 `null` |
| `food_trucks[].distance_m` | integer | 요청 위치에서의 거리(m, 반올림) |
| `food_trucks[].latitude` | number | 영업 위치 위도 |
| `food_trucks[].longitude` | number | 영업 위치 경도 |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `lat`·`lng`가 없거나 10진수가 아니거나 범위를 벗어남, `radius`가 `100`~`5000` 정수가 아님 |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(IP 당 1분 60회, `CUSTOMER-2`와 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### CUSTOMER-2. 내 주변 푸드트럭 상세 조회

```
GET /api/v1/customer/food-trucks/:shareSlug
```

> 인증 불필요 (`Authorization` 헤더를 보지 않는다. 보내도 무시)
>
> - 공유 링크(`/t/{share_slug}`)나 목록([CUSTOMER-1](#customer-1-내-주변-푸드트럭-목록-조회))의 `share_slug`로 트럭 하나와 **오늘(KST)** 영업 정보·메뉴를 본다. "오늘"은 `STORE-SESSION-1`과 같은 KST 날짜다(KST 자정 = UTC 15:00에 바뀐다).
> - 오늘 세션은 상태와 관계없이(`preparing`·`open`·`closed`) 본다. 세션이 있고 위치(좌표)가 설정됐으면 `status`·`location_label`·`open_time`·`close_time`·`latitude`·`longitude`를 채운다.
> - 오늘 세션이 없거나 위치(좌표)를 정하지 않았으면 `status`·`location_label`·`open_time`·`close_time`·`distance_m`·`latitude`·`longitude`는 모두 `null`이다(`status`도 `null`). 이때도 200이고 `id`·`name`·`menus`는 준다.
> - `distance_m`: `lat`·`lng`를 **둘 다** 보냈고 오늘 위치가 있을 때만, 요청 위치와 영업 위치 사이의 하버사인 거리(지구 반지름 6,371,008.8m)를 반올림한 정수(m). 아니면 `null`.
> - 메뉴(`id` 오름차순):
>   - 오늘 세션이 없거나 `preparing`이면(위치 유무와 관계없이) 트럭의 **판매 중**(`is_active = true`) 메뉴. `id`는 메뉴 id.
>   - `open`·`closed`면 오픈 때 저장한 **세션 메뉴 스냅샷**. `id`는 세션 메뉴 id, `name`·`price`는 오픈 때 값이다(오픈 뒤 메뉴 이름·가격을 바꿔도 반영되지 않는다).
>   - `is_sold_out`은 `sold_out_date = 오늘(KST)`이면 `true`. 스냅샷은 연결된 원본 메뉴의 `sold_out_date`로 판정하므로 오픈 뒤 품절 토글(`MENU-6`)이 반영된다. 원본 메뉴가 지워졌으면 `false`.
> - `description`은 트럭 소개글(`FOOD-TRUCK-2`·`FOOD-TRUCK-3`)이다. 오늘 세션과 관계없이 주며, 없으면 `null`.
> - 응답에는 사장님 정보·세션 id·내부 날짜를 넣지 않는다. `share_slug`는 요청 경로에 있으므로 응답에 다시 넣지 않는다.

**Path Parameter**

| 이름 | 설명 |
|---|---|
| `shareSlug` | 트럭의 공유 식별자(`share_slug`). 소문자·숫자·하이픈(`-`) 1~64자(`^[a-z0-9-]{1,64}$`). 형식이 다르면(대문자·65자 이상 등) 조회하지 않고 없는 슬러그와 같은 404 |

**Query Parameter**

| 이름    | 필수 | 설명                                         |
| ----- | -- | ------------------------------------------ |
| `lat` | X  | 현재 위도. `-90`~`90`의 10진수. `lng`와 함께 보낼 때만 `distance_m`을 계산한다 |
| `lng` | X  | 현재 경도. `-180`~`180`의 10진수. `lat`와 함께 보낼 때만 `distance_m`을 계산한다 |

- `lat`·`lng`는 둘 다 보내거나 둘 다 생략한다. 하나만 보내면 400.
- 형식은 CUSTOMER-1과 같다(부호 `-`와 소수점만 쓰는 10진수. 빈 값·공백·문자·`NaN`·`Infinity`·지수 표기·`+` 부호·여러 번 보낸 값·`37.`·`.5`는 400).
- 정의하지 않은 쿼리 파라미터는 무시한다.

**Request Body** 없음

**Response 200**

```json
{
  "id": 1,
  "name": "타코야끼 달인",
  "description": "겉바속촉 타코야끼를 굽습니다.",
  "status": "preparing",
  "location_label": "행복아파트 정문 앞",
  "open_time": "16:00",
  "close_time": "21:00",
  "distance_m": 120,
  "latitude": 37.1234567,
  "longitude": 127.1234567,
  "menus": [
    { "id": 1, "name": "타코야끼 8알", "price": 5000, "is_sold_out": false },
    { "id": 2, "name": "타코야끼 12알", "price": 7000, "is_sold_out": false },
    { "id": 3, "name": "치즈 타코야끼", "price": 6000, "is_sold_out": false }
  ]
}
```

> `lat`·`lng`를 보내지 않으면 `distance_m`은 `null`이다.

오늘 세션이 없거나 위치를 정하지 않은 경우:

```json
{
  "id": 1,
  "name": "타코야끼 달인",
  "description": null,
  "status": null,
  "location_label": null,
  "open_time": null,
  "close_time": null,
  "distance_m": null,
  "latitude": null,
  "longitude": null,
  "menus": [
    { "id": 1, "name": "타코야끼 8알", "price": 5000, "is_sold_out": false }
  ]
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | integer | 푸드트럭 id |
| `name` | string | 푸드트럭 이름 |
| `description` | string \| null | 푸드트럭 소개글. 없으면 `null` |
| `status` | string \| null | 오늘 영업 상태. `preparing` \| `open` \| `closed`. 오늘 정보가 없으면 `null` |
| `location_label` | string \| null | 영업 위치 이름. 오늘 정보가 없으면 `null` |
| `open_time` | string \| null | 영업 시작 시간(`HH:mm`). 정하지 않았거나 오늘 정보가 없으면 `null` |
| `close_time` | string \| null | 영업 종료 시간(`HH:mm`). 정하지 않았거나 오늘 정보가 없으면 `null` |
| `distance_m` | integer \| null | 요청 위치에서의 거리(m, 반올림). `lat`·`lng`가 없거나 오늘 정보가 없으면 `null` |
| `latitude` | number \| null | 영업 위치 위도. 오늘 정보가 없으면 `null` |
| `longitude` | number \| null | 영업 위치 경도. 오늘 정보가 없으면 `null` |
| `menus` | array | 메뉴(`id` 오름차순). 없으면 `[]` |
| `menus[].id` | integer | 오늘 세션이 없거나 `preparing`이면 메뉴 id, `open`·`closed`면 세션 메뉴 id |
| `menus[].name` | string | 메뉴 이름(스냅샷은 오픈 때 이름) |
| `menus[].price` | integer | 가격(스냅샷은 오픈 때 가격) |
| `menus[].is_sold_out` | boolean | 오늘(KST) 품절 여부. 스냅샷은 원본 메뉴로 판정, 원본이 지워졌으면 `false` |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `lat`·`lng` 중 하나만 보냄, 10진수가 아니거나 범위를 벗어남 |
| 404 | `NOT_FOUND` | 그 `share_slug`의 푸드트럭이 없음(형식이 틀린 슬러그 포함, 메시지 같음) |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(IP 당 1분 60회, `CUSTOMER-1`과 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 7. 알림 (Notification)

> **웹 푸시(VAPID)** 로 손님 브라우저에 트럭 오픈 알림을 보내기 위한 구독 API 와, 사장님이 오픈할 때의 발송 규칙이다.
>
> **오픈 알림 발송**
>
> - **시점**: [STORE-SESSION-2](#store-session-2-오픈하기) 오픈이 성공한 직후 서버가 **비동기로** 대상을 골라 발송 큐(DB `push_deliveries`)에 대상마다 한 건씩 넣고, 서버 안 발송 작업자가 **2초마다** 큐를 확인해 보낸다(오픈 뒤 보통 몇 초 안에 도착). 오픈 응답은 큐에 넣기·발송을 기다리지 않으며, 늦거나 실패해도 오픈 응답(상태 코드·본문)은 바뀌지 않는다. 오픈이 실패하면(400·401·403·404·409·500) 보내지 않는다.
> - **횟수**: 한 세션은 오픈이 한 번만 성공하므로(다시 오픈하면 409) **트럭당 하루 한 번**이다.
> - **대상** (같은 브라우저(`endpoint`)는 한 번만 받는다):
>   1. 그 트럭을 구독한 브라우저([NOTIFICATION-1](#notification-1-오픈-알림-구독)).
>   2. 주변 구독([NOTIFICATION-2](#notification-2-주변-트럭-오픈-알림-구독)) 중 세션 위치(오픈한 세션의 좌표)가 구독 지점에서 `radius` 이내인 브라우저. 거리는 6장과 같은 하버사인(구 반지름 6,371,008.8m) 직선거리이고, 반경과 같으면 포함한다.
>   - 트럭 구독·주변 후보는 한 번에 각각 최대 999개까지 읽는다(넘으면 서버 경고 로그, 일부가 빠질 수 있음).
> - **내용**: 서비스 워커의 `push` 이벤트가 받는 JSON(`event.data.json()`). 공개 정보만 담는다.
>
>   | 필드 | 타입 | 설명 |
>   |---|---|---|
>   | `type` | string | 항상 `truck_opened` |
>   | `food_truck_id` | integer | 오픈한 푸드트럭 id |
>   | `title` | string | `<트럭 이름> 오픈` (예: `타코야끼 달인 오픈`) |
>   | `body` | string | 세션 위치 이름(`location_label`). 없으면 빈 문자열 |
>   | `url` | string | 손님 공유 페이지 주소(오픈 응답의 `share_url`과 같음) |
>
> - **보관 시간(TTL)**: 오픈 뒤(큐에 넣은 뒤) **1시간**. 그 안에 보내지 못한 발송은 서버가 보내지 않고 버리며, 보낼 때 푸시 서비스 TTL 도 남은 시간(DB 시각 기준, 초 단위 내림, 최대 3600초)으로 줘서 오픈 뒤 1시간이 지나면 푸시 서비스도 버린다. 한 번에 최대 50건을 꺼내 동시에 최대 10건씩 보내고, 푸시 서비스 요청은 10초 소켓 타임아웃.
> - **만료 처리**: 푸시 서비스가 `404`·`410`으로 답하면 그 브라우저 구독을 지운다(그 브라우저의 트럭·주변 구독과 남은 발송도 함께 지워진다). 손님은 다시 구독해야 알림을 받는다.
> - **재시도**: 그 밖의 실패(429·5xx·네트워크 오류 등)는 구독을 지우지 않고 **최대 3번까지** 시도한다. 첫 실패 뒤 **30초**, 두 번째 실패 뒤 **2분** 뒤에 다시 보내고, 세 번째도 실패하면 버린다(서버 로그). 1시간(TTL)이 지나면 남은 시도가 있어도 버린다.
> - **서버 재시작·여러 대**: 큐가 DB 에 있으므로 서버가 재시작돼도 남은 발송을 이어서 보낸다. 작업자는 꺼낸 발송을 120초 동안 잡아 두므로(임대) 서버가 여러 대여도 한 발송을 동시에 두 서버가 보내지 않는다. 보내는 중에 서버가 멈추면 120초 뒤 다른 서버(또는 재시작한 서버)가 다시 보낸다(이 경우도 시도 횟수에 들어가며, 드물게 같은 알림이 두 번 갈 수 있다). 서버가 종료될 때는 보내는 중인 발송을 최대 5초 기다린다.
> - 보내기 직전에 저장된 `endpoint`가 아래 허용 목록 규칙에 맞는지 다시 확인하고, 맞지 않으면 보내지 않고 그 발송을 버린다. 서버 로그에는 `endpoint`·키 원문 대신 발송 id·구독 id·푸시 서비스 호스트만 남긴다.
>
> **구독 보관 기간**
>
> - **주변 구독**([NOTIFICATION-2](#notification-2-주변-트럭-오픈-알림-구독))은 마지막으로 보낸(만들거나 다시 보낸) 뒤 **`NEARBY_SUBSCRIPTION_RETENTION_DAYS`일(기본 90일)** 이 지나면 서버가 지운다. 손님 위치를 필요 이상 오래 두지 않기 위해서다. 서버는 기동 직후와 그 뒤 24시간마다 정리하므로, 실제 삭제는 기간이 지난 뒤 최대 하루 늦을 수 있다.
> - 같은 값으로 다시 보내도 보관 기간이 그때부터 다시 시작된다. **프론트는 앱(페이지)을 열 때 주변 알림이 켜져 있으면 NOTIFICATION-2 를 다시 보내 갱신하기를 권장**한다(응답은 그대로 204). 지워진 뒤에는 손님이 다시 구독해야 알림을 받는다(서버가 따로 알리지 않는다).
> - **트럭 구독**([NOTIFICATION-1](#notification-1-오픈-알림-구독))은 기간과 무관하게 손님이 해지([NOTIFICATION-3](#notification-3-오픈-알림-구독-해지))하거나 푸시 서비스가 만료를 알릴 때(위 만료 처리)까지 유지한다.
> - 트럭 구독도 주변 구독도 하나도 남지 않은 브라우저 구독(`endpoint`·키)은 마지막으로 보낸 뒤 같은 기간이 지나면 함께 지운다. 트럭 구독이 하나라도 있으면 지우지 않는다.
>
> **구독 API 공통**
>
> - 인증 불필요(`Authorization` 헤더를 보지 않는다. 보내도 무시). 손님은 로그인하지 않으므로 브라우저의 푸시 구독(`endpoint`)이 손님 하나를 대신한다.
> - 흐름: 브라우저가 [NOTIFICATION-4](#notification-4-웹-푸시-공개키-조회)로 서버 공개키를 받아 `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: public_key })`로 구독을 만들고, `subscription.toJSON()` 결과를 그대로 `subscription`에 넣어 보낸다(`expirationTime` 등 다른 필드는 무시).
> - **요청 수 제한**: 6장 손님 API 와 **같은 바구니**로 센다(IP 당 1분 `CUSTOMER_RATE_LIMIT_PER_MINUTE`회, 기본 60, `CUSTOMER-1`·`CUSTOMER-2`·`NOTIFICATION-1~5` 합산). 넘으면 `429` `TOO_MANY_REQUESTS` + `Retry-After`(6장과 같은 형식). 실패 응답(400·404·409)도 센다.
> - 응답 본문·서버 로그에 `endpoint`·키 원문을 남기지 않는다(400 메시지에도 받은 값을 넣지 않는다).
>
> **`subscription` 검사 (NOTIFICATION-1·2 공통)**
>
> - `subscription`: 필수 객체 `{ endpoint, keys: { p256dh, auth } }`.
> - `endpoint`: 서버가 나중에 이 주소로 요청을 보내므로(SSRF 방지) 알려진 푸시 서비스 주소만 받는다.
>   - 1000자 이하, 공백·`\`·ASCII 밖 문자 없음, URL 로 해석되고 `https`, 포트 없음(`:443`도 400), 사용자 정보(`user:pass@`·빈 `@`) 없음.
>   - 호스트가 `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com` 중 하나와 **정확히** 같거나, `*.notify.windows.com`의 **서브도메인**(`evilnotify.windows.com`·`notify.windows.com` 자체는 400). IP 주소·`localhost`·끝에 점(`.`)이 붙은 호스트는 400.
>   - **표준형만** 받는다: URL 로 정규화한 값이 보낸 문자열과 정확히 같아야 한다(브라우저가 주는 값 그대로). 대문자 스킴·호스트, `https:host`(슬래시 없음), 퍼센트 인코딩 호스트(`fcm%2Egoogleapis.com`), `..` 경로처럼 정규화하면 바뀌는 값은 400.
> - `keys.p256dh`: base64url(패딩 `=` 없음, `+`·`/` 없음), 디코드하면 65바이트이고 첫 바이트가 `0x04`인 P-256 곡선 위의 점(비압축 공개키). 아니면 400.
> - `keys.auth`: base64url(패딩 없음), 디코드하면 16바이트.
> - 정의하지 않은 필드는 무시한다.

### NOTIFICATION-1. 오픈 알림 구독

```
POST /api/v1/customer/food-trucks/:foodTruckId/subscribe
```

> 인증 불필요
>
> - 이 브라우저가 이 트럭의 오픈 알림을 구독한다. `:foodTruckId`는 양의 정수다(`abc`·`0`·`01`·`1e3`은 400).
> - 같은 `endpoint`의 구독이 이미 있으면 키(`p256dh`·`auth`)를 새 값으로 바꾼다(브라우저가 구독을 갱신한 경우).
> - 이미 구독한 트럭을 다시 보내면 그대로 204(멱등).
> - 브라우저(`endpoint`) 하나당 트럭 **100개**까지 구독한다. 이미 100개면 **새 트럭**은 409 `CONFLICT`(이미 구독한 트럭은 다시 보내도 204). 동시 요청이면 상한을 조금 넘을 수 있다.
> - 트럭이 없으면 404 이고 아무것도 저장하지 않는다.

**Request Body**

```json
{
  "subscription": {
    "endpoint": "https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE...",
    "expirationTime": null,
    "keys": {
      "p256dh": "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
      "auth": "tBHItJI5svbpez7KI4CCXg"
    }
  }
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `subscription` | object | O | 브라우저 `PushSubscription.toJSON()` 결과 |
| `subscription.endpoint` | string | O | 푸시 서비스 주소(위 검사 규칙) |
| `subscription.keys.p256dh` | string | O | 브라우저 공개키. base64url, 디코드 65바이트, P-256 곡선 위의 비압축 점(`0x04`로 시작) |
| `subscription.keys.auth` | string | O | 인증 비밀. base64url, 디코드 16바이트 |

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아님, `subscription`이 없거나 객체가 아님, `endpoint`·`p256dh`·`auth`가 위 검사 규칙에 맞지 않음 |
| 404 | `NOT_FOUND` | 그 id 의 푸드트럭이 없음 (`푸드트럭을 찾을 수 없습니다.`) |
| 409 | `CONFLICT` | 이 브라우저가 이미 트럭 100개를 구독함(새 트럭일 때만). `오픈 알림은 푸드트럭 100개까지 구독할 수 있습니다.` |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(손님 API 와 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### NOTIFICATION-2. 주변 트럭 오픈 알림 구독

```
POST /api/v1/customer/notifications/nearby
```

> 인증 불필요
>
> - (`lat`, `lng`)에서 `radius`(m) 안에서 트럭이 오픈하면 알림을 받도록 구독한다.
> - 브라우저(`endpoint`) 하나당 영역 **하나**다. 다시 보내면 이전 영역을 **교체**한다. 키도 NOTIFICATION-1 처럼 갱신한다.
> - 트럭 구독(NOTIFICATION-1)과 따로다(서로 지우거나 바꾸지 않는다).
> - `lat`·`lng`·`radius`는 [CUSTOMER-1](#customer-1-내-주변-푸드트럭-목록-조회)과 같은 범위·메시지를 쓰지만, JSON 본문이라 **숫자(JSON number)** 로 보낸다(`"37.5"` 같은 문자열은 400).

**Request Body**

```json
{
  "subscription": {
    "endpoint": "https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE...",
    "expirationTime": null,
    "keys": {
      "p256dh": "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
      "auth": "tBHItJI5svbpez7KI4CCXg"
    }
  },
  "lat": 37.1234567,
  "lng": 127.1234567,
  "radius": 1000
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `subscription` | object | O | NOTIFICATION-1 과 같음 |
| `lat` | number | O | 영역 중심 위도. `-90`~`90` |
| `lng` | number | O | 영역 중심 경도. `-180`~`180` |
| `radius` | integer | X | 반경(m). `100`~`5000` 정수, 기본값 `1000` |

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `subscription` 검사 실패(NOTIFICATION-1 과 같음), `lat`·`lng`가 없거나 숫자가 아니거나 범위를 벗어남, `radius`가 `100`~`5000` 정수가 아님 |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(손님 API 와 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### NOTIFICATION-3. 오픈 알림 구독 해지

```
DELETE /api/v1/customer/food-trucks/:foodTruckId/subscribe
```

> 인증 불필요
>
> - 이 브라우저(`endpoint`)의 이 트럭 구독만 지운다. 다른 트럭 구독·주변 구독은 그대로다.
> - 구독이나 트럭이 없어도 204 다(존재 여부를 알려 주지 않는다).
> - `endpoint`는 구독할 때와 같은 검사를 한다(맞지 않으면 400).

**Request Body**

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE..."
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `endpoint` | string | O | 구독할 때 보낸 `subscription.endpoint` |

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `:foodTruckId`가 양의 정수가 아님, `endpoint`가 없거나 검사 규칙에 맞지 않음 |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(손님 API 와 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

### NOTIFICATION-4. 웹 푸시 공개키 조회

```
GET /api/v1/customer/notifications/vapid-public-key
```

> 인증 불필요
>
> - 서버의 VAPID 공개키(환경 변수 `VAPID_PUBLIC_KEY`, base64url)를 돌려준다. 브라우저 `pushManager.subscribe`의 `applicationServerKey`에 넣는다.
> - 키가 바뀌면 기존 구독으로는 보낼 수 없으므로 서버는 키를 바꾸지 않는 것을 원칙으로 한다.

**Request Body** 없음

**Response 200**

```json
{
  "public_key": "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `public_key` | string | VAPID 공개키(base64url, 디코드 65바이트) |

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(손님 API 와 합산). `Retry-After` 헤더 |

---

### NOTIFICATION-5. 주변 트럭 오픈 알림 구독 해지

```
DELETE /api/v1/customer/notifications/nearby
```

> 인증 불필요
>
> - 이 브라우저(`endpoint`)의 주변 구독을 지운다. 트럭 구독(NOTIFICATION-1)은 그대로다.
> - 구독이 없어도 204 다.
> - `endpoint`는 구독할 때와 같은 검사를 한다(맞지 않으면 400).

**Request Body**

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE..."
}
```

**Response 204** No Content (본문 없음)

**에러**

| HTTP Status | code | 설명 |
|---|---|---|
| 400 | `BAD_REQUEST` | `endpoint`가 없거나 검사 규칙에 맞지 않음 |
| 429 | `TOO_MANY_REQUESTS` | 요청 수 제한 초과(손님 API 와 합산). `Retry-After` 헤더 |
| 500 | `INTERNAL_SERVER_ERROR` | 서버 내부 오류 (DB 오류 등) |

---

## 8. 헬스 체크 (Health)

### HEALTH-1. 서버 상태 확인

```
GET /api/v1/health
```

> 인증 불필요
>
> 서버가 떠 있는지 확인한다(배포 확인용). DB 연결 상태는 확인하지 않는다.

**Request Body** 없음

**Response 200**

```json
{
  "status": "ok"
}
```

---

## 부록. Notion 원문과 다르게 옮긴 부분

Notion 원문의 오타나 앞뒤가 맞지 않는 부분을 아래처럼 정리했다. 원문 쪽이 의도라면 이 문서를 고친다.


| ID                     | Notion 원문                              | 이 문서                   | 이유                                    |
| ---------------------- | -------------------------------------- | ---------------------- | ------------------------------------- |
| AUTH-1 | 응답 `user`가 `{ userId, role, nickname }` | `{ id, nickname }` | 프론트(`SocialLoginResult`)가 `user.id`를 쓰고, 역할 구분이 없음(트럭을 등록하면 사장님) |
| AUTH-1 | `provider_token`의 의미가 없음 | OAuth 인가 코드(`code`) | 프론트가 콜백에서 받은 `code`를 그대로 넘김 |
| AUTH-2                 | Request Body가 `access_token`           | `refresh_token`        | 설명이 refresh\_token 검증·교체 흐름임          |
| CUSTOMER-1 | 목록 항목에 `share_slug` 없음 | 항목마다 `share_slug` 추가 | 목록에서 상세(CUSTOMER-2)·공유 페이지로 이동하려면 슬러그가 필요함 |
| CUSTOMER-1 | 예시가 항목 2개에 `total: 4`, `open_count: 2` | `total: 2`, `open_count: 1` | `total`·`open_count`는 반경 안 트럭 전체 수이고, 예시는 반경 안 트럭이 이 2개뿐인 경우 |
| LOCATION-1, LOCATION-2 | 일부 예시의 `longitude`가 `37.x`             | `127.x`                | 같은 API 응답 예시는 `127.x`이고, 국내 경도 범위가 맞음 |
| LOCATION-1, LOCATION-2, LOCATION-5 | 장소 고정(별) 기능·필드 없음 | `PATCH /api/v1/food-trucks/:foodTruckId/locations/:locationId/favorite`(`is_favorite`) 추가, `LOCATION-1`·`LOCATION-2` 응답에 `is_favorite` 추가 | 원문에 없음. 프론트에서 자주 가는 장소를 목록 맨 위에 고정하는 상태를 서버에 저장하려고 |
| LOCATION-4 | 본문·응답에 영업 시간 없음 | 선택 필드 `open_time`·`close_time`(`HH:mm`) 추가, 응답에도 포함 | 손님 화면 영업 시간 입력 경로가 없어서 |
| MENU-6                 | 표는 `PUT`, 본문은 `POST`                   | `PUT`                  | 표의 유형을 기준으로 함                         |
| MENU-6                 | 품절 시 `sold_out_date = null`, 해제 시 `오늘` | 품절 시 `오늘`, 해제 시 `null` | 응답 예시(`is_sold_out: true` + 날짜)와 맞춤   |
| STORE-SESSION-1 | 예시 `menus`가 `[{ "id": 1, "name": "타코야끼 8알 외 2개" }]` 요약 | `menus`는 메뉴 목록(`{ id, name }`마다 한 개), `menu_count`는 그 개수 | `menu_count`와 맞고, 요약 문구는 프론트가 목록으로 만들 수 있음 |
| STORE-SESSION-1 | 응답에 영업 시간 없음 | `open_time`·`close_time`(`HH:mm` 또는 `null`) 추가 | LOCATION-4 로 저장한 영업 시간을 사장님 홈에서 다시 보여 주려고 |
| STORE-SESSION-2 | `share_url` 예시가 `https://오늘어디서팔아요.kr/tk-달인-오늘` | 프론트 origin + `/t/{share_slug}` | `FOOD-TRUCK-1`·`FOOD-TRUCK-2`의 `share_url`과 같은 공유 페이지 주소 규칙에 맞춤 |
| STORE-SESSION-3        | 표의 경로가 `/api/v1/session/...`           | `/api/v1/sessions/...` | 본문 경로와 다른 세션 API의 복수형에 맞춤             |
| FOOD-TRUCK-3 | 트럭 이름·소개글 수정 API 없음, 트럭에 소개글 필드 없음 | `PUT /api/v1/food-trucks/:foodTruckId`(`name`·`description`) 추가, `FOOD-TRUCK-1~3`·`CUSTOMER-2` 응답에 `description` 추가, 등록(`FOOD-TRUCK-2`)에 선택 `description` 추가 | 원문에 없음. 등록 뒤 이름을 바꿀 방법이 없고, 손님 공유 페이지에 보여 줄 트럭 소개가 필요함 |
| CUSTOMER-2             | 표의 경로가 `/api/v1/cuistomer/...`         | `/api/v1/customer/...` | 오타, 본문 경로와 맞춤                         |
| CUSTOMER-2 | 위치 입력 없이 응답에 `distance_m` | 선택 쿼리 `lat`·`lng` 추가, 없으면 `distance_m: null` | 거리를 계산할 기준 위치가 없음 |
| CUSTOMER-2 | 오늘 정보가 없을 때(세션 없음·위치 없음)의 응답이 없음 | 200, `status`·`location_label`·`open_time`·`close_time`·`distance_m`·`latitude`·`longitude`는 `null` | 공유 링크는 영업하지 않는 날에도 열리므로 트럭 이름·메뉴는 보여 준다 |
| CUSTOMER-1, CUSTOMER-2 | 요청 수 제한 없음 | IP 당 1분 60회(두 API 합산), 넘으면 `429` `TOO_MANY_REQUESTS` + `Retry-After` | 인증 없는 공개 API 라 과도한 호출(크롤링·DB 부하)을 막음 |
| NOTIFICATION-1~5 | NOTIFICATION-1·2 는 경로만 있고 요청·응답이 없음, 해지·공개키 조회 API 없음 | 요청 형식(`subscription` = 브라우저 `PushSubscription.toJSON()`, 주변은 `lat`·`lng`·`radius`)·204 응답·에러 표 작성, 해지(NOTIFICATION-3·5)·공개키 조회(NOTIFICATION-4) 추가 | 원문에 없음. 웹 푸시(VAPID) 구독에는 서버 공개키가 필요하고, 손님이 알림을 끌 방법이 있어야 함. 오픈 알림은 STORE-SESSION-2 오픈 성공 직후 비동기로 발송(규칙은 7장 참고) |
| 전체                     | 키에 따옴표가 없거나 쉼표가 빠진 JSON 예시             | 올바른 JSON               | 표기만 정리, 필드는 원문과 같음                    |
