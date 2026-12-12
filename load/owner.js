// 사장님 흐름 부하 시나리오. 규칙: docs/LOAD_TEST.md
// 내 트럭(FOOD-TRUCK-1) → 오늘 세션(STORE-SESSION-1) → 메뉴 목록(MENU-1) → 품절 토글(MENU-6) 두 번(켜기·끄기)
//
// 먼저 `npm run load:tokens` 로 load/.tokens.json 을 만든다(시드 사장님 access token, 기본 2시간 유효).
// 실행 예: k6 run -e PROFILE=load -e BASE_URL=http://localhost:3000 -e LOAD_TARGET_HOST=localhost:3000 load/owner.js
// 선택 환경 변수
// - TOKENS_FILE: 토큰 파일 경로(이 스크립트 기준 상대 경로, 기본 ./.tokens.json)
//
// 오픈·마감(STORE-SESSION-2·3)은 하루 한 번만 되는 상태 변경이라 넣지 않는다.
// 오늘 세션 조회는 세션이 없으면 만든다(시드의 '새로 시작한 트럭'은 preparing 세션이 생긴다).

import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';
import { API, buildOptions, json, thinkTime } from './lib/config.js';

export const options = buildOptions({
  'http_req_duration{endpoint:me}': ['p(95)<500'],
  'http_req_duration{endpoint:sessions_today}': ['p(95)<500'],
  'http_req_duration{endpoint:menus}': ['p(95)<500'],
  'http_req_duration{endpoint:sold_out}': ['p(95)<500'],
});

const TOKENS_FILE = (__ENV.TOKENS_FILE || './.tokens.json').trim();

/** 토큰 목록. init 단계에서 한 번 읽어 VU 끼리 나눠 쓴다(메모리 절약). */
const tokens = new SharedArray('owner-tokens', () => {
  let parsed;
  try {
    parsed = JSON.parse(open(TOKENS_FILE));
  } catch {
    throw new Error(
      `토큰 파일(${TOKENS_FILE})을 읽지 못했습니다. 먼저 npm run load:tokens 를 실행하세요.`,
    );
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every(
      (entry) =>
        entry &&
        typeof entry.token === 'string' &&
        Number.isInteger(entry.foodTruckId) &&
        Number.isInteger(entry.userId),
    )
  ) {
    throw new Error(
      `토큰 파일(${TOKENS_FILE}) 형식이 틀립니다. npm run load:tokens 로 다시 만드세요.`,
    );
  }
  return parsed;
});

/** 다른 VU 가 같은 메뉴를 먼저 토글해 난 409(충돌) 수. 실패로 세지 않고 따로 본다. */
const soldOutConflicts = new Counter('sold_out_conflicts');

const SOLD_OUT_EXPECTED = http.expectedStatuses(200, 409);

export default function () {
  // VU 마다 토큰 하나를 돌려 쓴다(VU 수가 토큰 수보다 많으면 여러 VU 가 같은 사장님이 된다).
  const owner = tokens[(__VU - 1) % tokens.length];
  const params = (endpoint, name) => ({
    headers: { Authorization: `Bearer ${owner.token}` },
    tags: { endpoint, name },
  });
  const truckBase = `${API}/food-trucks/${owner.foodTruckId}`;

  const meRes = http.get(`${API}/food-trucks/me`, params('me', `${API}/food-trucks/me`));
  const me = json(meRes);
  check(meRes, {
    'me 200': (r) => r.status === 200,
    'me 내 트럭': () => me !== null && me.id === owner.foodTruckId,
  });
  sleep(thinkTime());

  const sessionRes = http.get(
    `${truckBase}/sessions/today`,
    params('sessions_today', `${API}/food-trucks/:id/sessions/today`),
  );
  const session = json(sessionRes);
  check(sessionRes, {
    'sessions/today 200': (r) => r.status === 200,
    'sessions/today 응답 모양': () =>
      session !== null && Number.isInteger(session.id) && Array.isArray(session.menus),
  });
  sleep(thinkTime());

  const menusRes = http.get(`${truckBase}/menus`, params('menus', `${API}/food-trucks/:id/menus`));
  const menus = json(menusRes);
  check(menusRes, {
    'menus 200': (r) => r.status === 200,
    'menus 응답 모양': () => Array.isArray(menus),
  });
  sleep(thinkTime());

  const active = Array.isArray(menus) ? menus.filter((menu) => menu && menu.is_active) : [];
  if (active.length === 0) return; // 메뉴가 없는 트럭(시드 '새로 시작한 트럭')은 토글하지 않는다.

  // 같은 사장님을 쓰는 VU 끼리 되도록 다른 메뉴를 고른다(같은 메뉴를 동시에 토글하면 409).
  const menu = active[Math.floor((__VU - 1) / tokens.length) % active.length];
  const soldOutUrl = `${truckBase}/menus/${menu.id}/sold-out`;
  const soldOutParams = {
    ...params('sold_out', `${API}/food-trucks/:id/menus/:menuId/sold-out`),
    responseCallback: SOLD_OUT_EXPECTED,
  };

  // 두 번 토글해 원래 상태로 되돌린다. 409 가 나면 그 자리에서 멈춘다.
  // 첫 토글이 409 면 상태가 그대로지만, 두 번째가 409 면 품절 상태가 뒤집힌 채 남는다(끝난 뒤 `npm run seed` 로 복원).
  for (let i = 0; i < 2; i += 1) {
    const res = http.put(soldOutUrl, null, soldOutParams);
    const body = json(res);
    check(res, {
      'sold-out 200 또는 409': (r) => r.status === 200 || r.status === 409,
      'sold-out 응답 모양': (r) =>
        r.status !== 200 || (body !== null && typeof body.is_sold_out === 'boolean'),
    });
    if (res.status === 409) {
      soldOutConflicts.add(1);
      break;
    }
    sleep(randomShortPause());
  }
  sleep(thinkTime());
}

/** 켜기·끄기 사이의 짧은 쉼(0.2~0.5초) */
function randomShortPause() {
  return 0.2 + Math.random() * 0.3;
}
