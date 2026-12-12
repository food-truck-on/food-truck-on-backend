# 부하테스트 (Load Test)

[k6](https://k6.io/)로 서버에 반복 가능한 부하를 주고, 합격 기준을 코드(thresholds)로 확인한다.
이 문서는 **무엇을, 어디에, 어떤 순서로** 돌리는지와 결과를 읽는 법을 정한다.

- 시드 데이터: [SEED.md](./SEED.md)
- 응답 모양·요청 수 제한: [API_SPEC.md](./API_SPEC.md) (6장 손님 화면)

---

## 1. 목적과 규칙

1. **운영(Render 운영 서버·운영 Supabase)에는 절대 돌리지 않는다.** 스테이징(운영과 다른 Supabase 프로젝트 + 로컬 또는 스테이징 서버)에서만 돌린다.
   - k6 스크립트는 `LOAD_TARGET_HOST`가 `BASE_URL`의 호스트(포트 포함)와 같을 때만 실행한다(대소문자 무시). 없거나 다르면 요청을 보내기 전에 멈춘다.
   - 토큰 발급(`npm run load:tokens`)은 시드와 같은 안전장치를 쓴다: `NODE_ENV=production`이면 거부하고, `SEED_TARGET_HOST`가 `SUPABASE_URL`의 호스트와 같아야 한다.
2. 테스트 데이터는 시드(`npm run seed`)만 쓴다. 사장님 시나리오는 시드 사장님(`users.provider_id = 'seed:owner-{키}'`) 토큰으로만 돈다.
3. 합격 기준은 스크립트의 `thresholds`가 정한다. 기준을 넘으면 k6가 0이 아닌 종료 코드로 끝난다.
4. 토큰 파일 `load/.tokens.json`과 결과 폴더 `load/results/`는 git에 올리지 않는다(`.gitignore`). 토큰은 화면·로그에 출력하지 않는다.

---

## 2. 파일

| 파일 | 내용 |
|---|---|
| `load/lib/config.js` | 공통 설정: `BASE_URL`·`LOAD_TARGET_HOST` 확인, 프로필(단계), 공통 합격 기준 |
| `load/customer.js` | 손님 흐름: 주변 목록(CUSTOMER-1) → 상세(CUSTOMER-2) |
| `load/owner.js` | 사장님 흐름: 내 트럭(FOOD-TRUCK-1) → 오늘 세션(STORE-SESSION-1) → 메뉴 목록(MENU-1) → 품절 토글(MENU-6) 두 번 |
| `load/rate-limit.js` | 손님 API 요청 수 제한(429) 확인. 기능 확인용이며 부하가 아니다 |
| `src/load-tokens.ts`, `src/load/load-tokens.ts` | `npm run load:tokens`: 시드 사장님 access token 발급 |

`load/*.js`는 k6 런타임 전용 ES 모듈이다(Node·TypeScript 빌드·oxlint 대상이 아니다).

---

## 3. 준비

### 3-1. 도구

- k6 v2 이상(Windows: `winget install k6` 또는 설치 파일, macOS: `brew install k6`). `k6 version`으로 확인한다.

### 3-2. 스테이징 DB

1. 운영과 **다른** Supabase 프로젝트를 만든다(무료 플랜 가능).
2. `supabase/migrations/`의 마이그레이션을 모두 적용한다(SQL 편집기 또는 `supabase db push`).
3. 서버 `.env`(또는 셸)의 `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`를 스테이징 프로젝트로 바꾸고, `SEED_TARGET_HOST`에 그 호스트를 적는다.
4. `npm run seed`로 시드를 넣는다. 주변 조회는 **오늘(KST) 세션**만 보므로 날이 바뀌면(또는 `SEED_DAYS`가 지나면) 다시 넣는다.

### 3-3. 서버 환경 변수

부하를 받을 서버(로컬은 watch 모드가 아닌 `npm run build && npm run start:prod` 권장, 또는 스테이징 서버)에 다음을 넣고 다시 띄운다.

| 환경 변수 | 부하테스트 값 | 이유 |
|---|---|---|
| `CUSTOMER_RATE_LIMIT_PER_MINUTE` | `100000` | 손님 API는 IP당 1분 60회 제한이 있다. k6는 한 IP에서 보내므로 그대로면 대부분 429가 난다. `customer.js`는 시작할 때 `X-RateLimit-Limit`이 1000 미만이면 경고한다. **`rate-limit.js`를 돌릴 때만** 원래 값(60)으로 둔다 |
| `TRUST_PROXY_HOPS` | 로컬은 `0`, 프록시(Render 등) 뒤는 실제 프록시 수 | 요청 수 제한의 IP 판정 기준. 로컬에서 `1`이면 k6가 보낸 `X-Forwarded-For`를 믿게 된다 |
| `JWT_ACCESS_SECRET` | 토큰 발급 때와 같은 값 | `owner.js`의 토큰은 이 키로 서명한다. 다르면 모두 401 |

### 3-4. 사장님 토큰 발급 (`owner.js`만 필요)

```bash
npm run load:tokens
```

- `nest build` 후 `node --env-file-if-exists=.env dist/load-tokens.js`를 실행한다. Nest 서버를 띄우지 않는다.
- 시드 사용자 중 트럭이 있는 사람마다 `{ userId, foodTruckId, token }`을 `load/.tokens.json`에 쓴다(디렉터리가 없으면 만든다). 시드 사용자가 없으면 실패한다.
- 토큰은 서버 `TokenService`와 같은 규칙(HS256, `sub` = 사용자 id 문자열)으로 서명한다. **access token만** 만든다(refresh token은 만들지 않으므로 여러 VU가 같은 refresh 토큰을 돌려 쓰다 회전 충돌이 나는 일이 없다).
- 검사 순서: `NODE_ENV=production` 거부 → `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SEED_TARGET_HOST` 일치 → `JWT_ACCESS_SECRET`(32자 이상) → `LOAD_TOKEN_EXPIRES_IN`. 하나라도 틀리면 DB에 접속하기 전에 멈춘다. 오류 메시지·로그에는 키·토큰·호스트 비교 값을 넣지 않는다(대상 호스트 한 줄만 출력).

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `SUPABASE_URL` | (필수) | 스테이징 Supabase URL |
| `SUPABASE_SERVICE_ROLE_KEY` | (필수) | 스테이징 service_role 키. 비밀 값 |
| `SEED_TARGET_HOST` | (필수) | `SUPABASE_URL`의 호스트(포트 포함). 시드와 같은 확인 |
| `JWT_ACCESS_SECRET` | (필수) | 부하를 받을 서버와 같은 값. 32자 이상 |
| `LOAD_TOKEN_EXPIRES_IN` | `2h` | 토큰 만료(숫자 + `s`·`m`·`h`·`d`). 테스트보다 길게 잡는다 |
| `LOAD_TOKENS_FILE` | `load/.tokens.json` | 출력 경로. 바꾸면 `owner.js`에 `-e TOKENS_FILE=`로 같은 파일을 넘긴다(스크립트 위치 기준 상대 경로). **`.gitignore`에 걸리는 경로(`load/.tokens.json`·`load/results/`)를 쓴다** — 다른 경로면 토큰이 커밋될 수 있다 |

---

## 4. 실행

k6 환경 변수는 `-e 이름=값`으로 넘기거나 셸 환경 변수로 둔다(`k6 run`은 셸 환경 변수도 읽는다).

| k6 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `BASE_URL` | (필수) | 대상 서버 주소. 예: `http://localhost:3000` |
| `LOAD_TARGET_HOST` | (필수) | `BASE_URL`의 호스트(포트 포함)를 그대로. 예: `localhost:3000` |
| `PROFILE` | `smoke` | `smoke` \| `load` \| `stress` \| `spike` (`customer.js`·`owner.js`) |
| `SEED_LAT`·`SEED_LNG` | `37.5666`·`126.9784` | 손님 조회 기준 좌표(시드 기준점과 같게). 이 주변 ±500m에서 무작위로 조회 |
| `MIN_RATE_LIMIT` | `1000` | `customer.js`가 경고를 내는 `X-RateLimit-Limit` 하한 |
| `TOKENS_FILE` | `./.tokens.json` | `owner.js` 토큰 파일(스크립트 위치 기준) |
| `RATE_LIMIT` | `60` | `rate-limit.js`: 서버 `CUSTOMER_RATE_LIMIT_PER_MINUTE`와 같은 값 |

### 4-1. 프로필

| 프로필 | 가상 사용자(VU) | 시간 | 용도 |
|---|---|---|---|
| `smoke` | 2명 고정 | 1분 | 스크립트·서버·데이터가 정상인지 확인. 항상 먼저 돌린다 |
| `load` | 0→50명(2분), 50명 유지(5분), 0명(1분) | 8분 | 평소 예상 부하 |
| `stress` | 50→100→200명 계단(각 2분 올리고 3분 유지), 0명(2분) | 17분 | 한계 지점 찾기 |
| `spike` | 0→300명(10초), 300명 유지(1분), 0명(10초) | 1분 20초 | 갑작스런 몰림 |

### 4-2. 명령

```bash
# 공통 (bash). PowerShell 은 -e 옵션으로 직접 넘긴다.
export BASE_URL=http://localhost:3000
export LOAD_TARGET_HOST=localhost:3000
mkdir -p load/results

# 손님 흐름
npm run load:smoke                                    # = k6 run -e PROFILE=smoke load/customer.js
k6 run -e PROFILE=load   --summary-export load/results/customer-load.json   load/customer.js
k6 run -e PROFILE=stress --summary-export load/results/customer-stress.json load/customer.js
k6 run -e PROFILE=spike  --summary-export load/results/customer-spike.json  load/customer.js

# 사장님 흐름 (먼저 npm run load:tokens)
k6 run -e PROFILE=smoke load/owner.js
k6 run -e PROFILE=load  --summary-export load/results/owner-load.json load/owner.js

# 요청 수 제한 확인 (서버 CUSTOMER_RATE_LIMIT_PER_MINUTE 를 60 으로 되돌리고, 1분 쉰 뒤)
k6 run load/rate-limit.js
```

PowerShell 예:

```powershell
k6 run -e BASE_URL=http://localhost:3000 -e LOAD_TARGET_HOST=localhost:3000 -e PROFILE=load --summary-export load/results/customer-load.json load/customer.js
```

### 4-3. 시나리오 동작

- **customer.js**: 기준 좌표 ±500m의 무작위 좌표로 주변 목록(반경 1000·3000m 섞음)을 부르고, 응답 `share_slug` 중 하나로 상세(같은 좌표 `lat`·`lng`)를 부른다. 요청 사이 1~3초 쉰다. 200과 응답 모양(`total`·`open_count`·`food_trucks` / `id`·`name`·`menus`)을 `check`한다. 주변에 트럭이 없으면 상세는 건너뛴다.
- **owner.js**: VU마다 토큰 하나를 돌려 쓴다(`(VU 번호 - 1) % 토큰 수`). 시드는 사장님 9명이라 VU가 9명을 넘으면 여러 VU가 같은 사장님이 된다.
  - 품절 토글은 판매 중 메뉴 하나를 두 번(켜기·끄기) 토글해 원래 상태로 되돌린다. 메뉴가 없는 트럭은 건너뛴다.
  - 같은 메뉴를 다른 VU가 동시에 토글하면 서버가 409를 준다. 409는 실패(`http_req_failed`)로 세지 않고 `sold_out_conflicts` 지표로 따로 센다. 첫 토글이 409면 두 번째는 보내지 않는다.
  - 두 번째 토글이 409면 품절 상태가 바뀐 채 남을 수 있다. 끝난 뒤 `npm run seed`를 다시 실행하면 시드 상태로 돌아온다.
  - 오늘 세션 조회는 세션이 없으면 만든다(시드 '새로 시작한 트럭'에 `preparing` 세션이 생긴다. 위치가 없어 손님 목록에는 나오지 않는다). 오픈·마감은 하루 한 번만 되는 상태 변경이라 넣지 않는다.
- **rate-limit.js**: VU 1명이 주변 목록을 `RATE_LIMIT + 10`번 연속 보낸다. 앞의 `RATE_LIMIT`번은 200, `RATE_LIMIT + 1`번째부터는 429 + `Retry-After`(양의 정수 초) + 에러 코드 `TOO_MANY_REQUESTS`인지 `check`한다. 모든 check가 통과해야 합격이다.

---

## 5. 합격 기준

`customer.js`·`owner.js` 공통(`load/lib/config.js`):

| 지표 | 기준 |
|---|---|
| `http_req_failed` | 1% 미만 (`owner.js`의 품절 토글 409는 실패로 세지 않음) |
| `http_req_duration` p(95) | 500ms 미만 |
| `http_req_duration` p(99) | 1500ms 미만 |
| 엔드포인트별 `http_req_duration{endpoint:...}` p(95) | 500ms 미만 |

- 엔드포인트 태그: `customer.js`는 `nearby`·`detail`, `owner.js`는 `me`·`sessions_today`·`menus`·`sold_out`. 요약에 태그별 줄이 따로 나온다.
- `check` 실패율은 합격 기준에 넣지 않았다. 요약의 `checks` 줄에서 확인한다(200이 아니거나 응답 모양이 틀린 요청).

---

## 6. 결과 읽기

- 끝나면 터미널에 요약이 나온다. 합격 기준을 넘은 지표에는 ✗ 표시가 붙고 종료 코드가 0이 아니다.
- `--summary-export load/results/<이름>.json`으로 요약을 JSON으로 남긴다(폴더는 미리 만든다). 같은 프로필 결과끼리 비교한다.
- 볼 것:
  - `http_req_duration{endpoint:...}`의 p(95)·p(99): 어떤 API가 느린지
  - `http_req_failed`: 실패율. 429가 보이면 서버 요청 수 제한을 올리지 않은 것이다
  - `checks`: 상태 코드·응답 모양 확인 결과
  - `sold_out_conflicts`(owner): 동시 토글 충돌 수. VU가 많을수록 늘어난다
  - `iterations`·`http_reqs`: 처리량(초당 요청 수)

---

## 7. 주의사항

- **운영 금지.** `BASE_URL`·`LOAD_TARGET_HOST`를 운영 주소로 적지 않는다. 운영 Supabase에는 시드·토큰 발급도 하지 않는다.
- **Render 무료 플랜**은 한동안 요청이 없으면 잠든다(콜드 스타트, 첫 응답이 수십 초). 스테이징 서버가 Render 라면 `smoke`를 한 번 돌려 깨운 뒤 본 테스트를 돌리고, 첫 결과는 버린다.
- **Supabase 무료 플랜**은 동시 연결·요청 수·데이터 전송량 한도가 있다. `stress`·`spike`는 한도에 먼저 걸릴 수 있으므로 결과가 서버 한계인지 DB 플랜 한계인지 구분한다(Supabase 대시보드의 사용량을 같이 본다).
- **refresh 토큰을 VU끼리 나눠 쓰지 않는다.** refresh 토큰은 재발급 때마다 바뀌어(회전) 같은 토큰을 여러 VU가 쓰면 서로를 무효로 만든다. 이번 구성은 access token만 쓴다. 토큰이 만료되면(기본 2시간) `npm run load:tokens`를 다시 실행한다.
- 요청 수 제한은 서버 메모리에 IP별로 센다. 한 PC의 k6는 한 IP이므로 부하 시나리오는 제한을 크게 올린 서버에서만 의미가 있다. 끝나면 서버 `CUSTOMER_RATE_LIMIT_PER_MINUTE`를 원래 값으로 되돌린다.
- 부하 결과는 k6를 돌린 PC의 성능·네트워크에도 영향을 받는다. 같은 PC·같은 네트워크에서 비교한다.
