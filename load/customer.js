// 손님 흐름 부하 시나리오: 주변 목록(CUSTOMER-1) → 상세(CUSTOMER-2). 규칙: docs/LOAD_TEST.md
//
// 실행 예: k6 run -e PROFILE=load -e BASE_URL=http://localhost:3000 -e LOAD_TARGET_HOST=localhost:3000 load/customer.js
// 선택 환경 변수
// - SEED_LAT·SEED_LNG: 기준 좌표(기본 서울시청 37.5666, 126.9784, 시드 기본값과 같음). 이 주변 ±500m 에서 무작위로 조회한다
// - MIN_RATE_LIMIT: setup 에서 서버 요청 수 제한(X-RateLimit-Limit)이 이 값보다 작으면 경고한다(기본 1000)
//
// 서버의 CUSTOMER_RATE_LIMIT_PER_MINUTE 를 충분히 크게(예: 100000) 올린 뒤 돌린다. 그대로(60)면 대부분 429 가 난다.

import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  API,
  buildOptions,
  decimalEnv,
  header,
  json,
  positiveIntEnv,
  randomBetween,
  thinkTime,
} from './lib/config.js';

export const options = buildOptions({
  'http_req_duration{endpoint:nearby}': ['p(95)<500'],
  'http_req_duration{endpoint:detail}': ['p(95)<500'],
});

const ORIGIN = {
  lat: decimalEnv('SEED_LAT', 37.5666, 85),
  lng: decimalEnv('SEED_LNG', 126.9784, 175),
};
/** 기준 좌표에서 흩뿌릴 거리(m) */
const JITTER_M = 500;
const METERS_PER_DEGREE_LAT = 111320;
const RADII = [1000, 3000];
const MIN_RATE_LIMIT = positiveIntEnv('MIN_RATE_LIMIT', 1000);

/** 기준 좌표 ±500m 안의 무작위 좌표. 서버가 지수 표기를 받지 않으므로 toFixed 로 10진 문자열을 만든다. */
function randomPoint() {
  const dLat = randomBetween(-JITTER_M, JITTER_M) / METERS_PER_DEGREE_LAT;
  const dLng =
    randomBetween(-JITTER_M, JITTER_M) /
    (METERS_PER_DEGREE_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180));
  return {
    lat: (ORIGIN.lat + dLat).toFixed(6),
    lng: (ORIGIN.lng + dLng).toFixed(6),
  };
}

function nearbyUrl(point, radius) {
  return `${API}/customer/food-trucks/nearby?lat=${point.lat}&lng=${point.lng}&radius=${radius}`;
}

/** 부하 전에 한 번: 서버 요청 수 제한이 너무 낮으면 경고한다(결과가 429 로 가득 찬다). */
export function setup() {
  const res = http.get(nearbyUrl({ lat: ORIGIN.lat.toFixed(6), lng: ORIGIN.lng.toFixed(6) }, 1000), {
    tags: { endpoint: 'setup' },
  });
  const limit = Number(header(res, 'X-RateLimit-Limit'));
  if (res.status === 429) {
    console.warn('[customer] setup 요청이 이미 429 입니다. 서버의 CUSTOMER_RATE_LIMIT_PER_MINUTE 를 올리고 1분 뒤 다시 실행하세요.');
  } else if (!Number.isFinite(limit)) {
    console.warn('[customer] 응답에 X-RateLimit-Limit 헤더가 없습니다. 서버 요청 수 제한 설정을 확인하세요.');
  } else if (limit < MIN_RATE_LIMIT) {
    console.warn(
      `[customer] 서버 요청 수 제한이 ${limit}/분 입니다(${MIN_RATE_LIMIT} 미만). 부하테스트 전에 CUSTOMER_RATE_LIMIT_PER_MINUTE 를 크게(예: 100000) 올리세요.`,
    );
  }
}

export default function () {
  const point = randomPoint();
  const radius = RADII[Math.floor(Math.random() * RADII.length)];

  const nearbyRes = http.get(nearbyUrl(point, radius), {
    tags: { endpoint: 'nearby', name: `${API}/customer/food-trucks/nearby` },
  });
  const nearby = json(nearbyRes);
  check(nearbyRes, {
    'nearby 200': (r) => r.status === 200,
    'nearby 응답 모양': () =>
      nearby !== null &&
      Number.isInteger(nearby.total) &&
      Number.isInteger(nearby.open_count) &&
      Array.isArray(nearby.food_trucks),
  });
  sleep(thinkTime());

  const trucks = nearby && Array.isArray(nearby.food_trucks) ? nearby.food_trucks : [];
  if (trucks.length === 0) return;
  const truck = trucks[Math.floor(Math.random() * trucks.length)];
  if (typeof truck.share_slug !== 'string') return;

  const detailRes = http.get(
    `${API}/customer/food-trucks/${encodeURIComponent(truck.share_slug)}?lat=${point.lat}&lng=${point.lng}`,
    { tags: { endpoint: 'detail', name: `${API}/customer/food-trucks/:shareSlug` } },
  );
  const detail = json(detailRes);
  check(detailRes, {
    'detail 200': (r) => r.status === 200,
    'detail 응답 모양': () =>
      detail !== null &&
      Number.isInteger(detail.id) &&
      typeof detail.name === 'string' &&
      Array.isArray(detail.menus),
  });
  sleep(thinkTime());
}
