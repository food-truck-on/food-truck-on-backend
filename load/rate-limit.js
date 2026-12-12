// 손님 API 요청 수 제한 확인(기능 확인용, 부하 아님). 규칙: docs/LOAD_TEST.md
// VU 1명이 주변 목록(CUSTOMER-1)을 RATE_LIMIT + 10 번 연속으로 보낸다.
// 앞의 RATE_LIMIT 번은 200, 그 뒤(기본 61번째부터)는 429 + Retry-After + TOO_MANY_REQUESTS 인지 check 한다.
//
// 실행 예: k6 run -e BASE_URL=http://localhost:3000 -e LOAD_TARGET_HOST=localhost:3000 load/rate-limit.js
// 선택 환경 변수
// - RATE_LIMIT: 서버의 CUSTOMER_RATE_LIMIT_PER_MINUTE 와 같은 값(기본 60)
// 주의: 같은 IP 로 최근 1분 안에 손님 API 를 부른 적이 있으면 앞부분도 429 가 되어 실패한다. 1분 쉬고 실행한다.

import http from 'k6/http';
import { check } from 'k6';
import { API, header, json, positiveIntEnv } from './lib/config.js';

const LIMIT = positiveIntEnv('RATE_LIMIT', 60);
const EXTRA = 10;

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    // 모든 check 가 통과해야 한다.
    checks: ['rate==1'],
  },
};

const EXPECTED = http.expectedStatuses(200, 429);

export default function () {
  const url = `${API}/customer/food-trucks/nearby?lat=37.5666&lng=126.9784&radius=1000`;
  for (let i = 1; i <= LIMIT + EXTRA; i += 1) {
    const allowed = i <= LIMIT;
    const res = http.get(url, {
      tags: { phase: allowed ? 'allowed' : 'blocked' },
      responseCallback: EXPECTED,
    });
    if (allowed) {
      check(res, {
        [`${LIMIT}번째까지 200`]: (r) => r.status === 200,
      });
      continue;
    }
    const body = json(res);
    const retryAfter = Number(header(res, 'Retry-After'));
    check(res, {
      [`${LIMIT + 1}번째부터 429`]: (r) => r.status === 429,
      '429 에 Retry-After(초) 헤더': () => Number.isInteger(retryAfter) && retryAfter > 0,
      '429 에러 코드 TOO_MANY_REQUESTS': () =>
        body !== null && body.error !== undefined && body.error.code === 'TOO_MANY_REQUESTS',
    });
  }
}
