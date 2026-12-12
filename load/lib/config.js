// k6 부하테스트 공통 설정. k6 런타임 전용 ES 모듈이다(Node 로 실행하지 않는다). 규칙: docs/LOAD_TEST.md
//
// 필수 환경 변수(-e 또는 셸 환경 변수)
// - BASE_URL: 대상 서버 주소. 예: http://localhost:3000 (끝 슬래시는 떼고 쓴다)
// - LOAD_TARGET_HOST: BASE_URL 의 호스트(포트 포함)를 그대로 적는다. 오타·운영 지정을 막는 확인용(대소문자 무시)
// 선택 환경 변수
// - PROFILE: smoke | load | stress | spike (기본 smoke). customer.js·owner.js 만 쓴다

const BASE_URL_PATTERN = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?$/i;

function requireEnv(key) {
  const value = __ENV[key];
  if (value === undefined || String(value).trim() === '') {
    throw new Error(`환경 변수 ${key} 가 설정되지 않았습니다. docs/LOAD_TEST.md 를 보세요.`);
  }
  return String(value).trim();
}

function parseBaseUrl() {
  const raw = requireEnv('BASE_URL').replace(/\/+$/, '');
  const match = BASE_URL_PATTERN.exec(raw);
  if (!match) {
    throw new Error('환경 변수 BASE_URL 은 http·https URL 이어야 합니다. 예: http://localhost:3000');
  }
  // userinfo(user:pass@)는 받지 않는다.
  if (match[2].includes('@')) {
    throw new Error('환경 변수 BASE_URL 에 사용자 정보(user@)를 넣지 마세요.');
  }
  return { url: raw, host: match[2].toLowerCase() };
}

function assertTargetHost(host) {
  const target = requireEnv('LOAD_TARGET_HOST').toLowerCase();
  if (target !== host) {
    throw new Error(
      '환경 변수 LOAD_TARGET_HOST 가 BASE_URL 의 호스트와 다릅니다. 부하를 줄 서버가 맞는지(운영이 아닌지) 확인한 뒤 BASE_URL 의 호스트(포트 포함)를 그대로 적으세요.',
    );
  }
}

const baseUrl = parseBaseUrl();
assertTargetHost(baseUrl.host);

export const BASE_URL = baseUrl.url;
/** 전역 prefix(`/api/v1`)까지 붙인 주소 */
export const API = `${BASE_URL}/api/v1`;

/** 프로필별 가상 사용자(VU) 단계 */
export const PROFILES = {
  // 2명, 1분: 스크립트·서버가 정상인지 확인
  smoke: { vus: 2, duration: '1m' },
  // 0→50명(2분), 50명 유지 5분, 종료(1분)
  load: {
    stages: [
      { duration: '2m', target: 50 },
      { duration: '5m', target: 50 },
      { duration: '1m', target: 0 },
    ],
  },
  // 50→100→200명 계단(각 단계 2분 올리고 3분 유지), 종료(2분)
  stress: {
    stages: [
      { duration: '2m', target: 50 },
      { duration: '3m', target: 50 },
      { duration: '2m', target: 100 },
      { duration: '3m', target: 100 },
      { duration: '2m', target: 200 },
      { duration: '3m', target: 200 },
      { duration: '2m', target: 0 },
    ],
  },
  // 0→300명(10초), 1분 유지, 종료(10초)
  spike: {
    stages: [
      { duration: '10s', target: 300 },
      { duration: '1m', target: 300 },
      { duration: '10s', target: 0 },
    ],
  },
};

/** 공통 합격 기준 */
export const COMMON_THRESHOLDS = {
  http_req_failed: ['rate<0.01'],
  http_req_duration: ['p(95)<500', 'p(99)<1500'],
};

/**
 * `PROFILE` 로 단계를 고르고 공통 합격 기준에 시나리오별 기준을 더한 k6 options 를 만든다.
 * `extraThresholds` 에는 태그별 기준(예: `'http_req_duration{endpoint:nearby}'`)을 넣어 엔드포인트별 응답시간을 따로 본다.
 */
export function buildOptions(extraThresholds = {}) {
  const name = (__ENV.PROFILE || 'smoke').trim().toLowerCase();
  const profile = PROFILES[name];
  if (!profile) {
    throw new Error(
      `환경 변수 PROFILE 은 ${Object.keys(PROFILES).join(' | ')} 중 하나여야 합니다.`,
    );
  }
  return {
    ...profile,
    thresholds: { ...COMMON_THRESHOLDS, ...extraThresholds },
    // 요약에 p(99)도 보이게 한다.
    summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  };
}

/** 응답 헤더를 대소문자 무시로 읽는다(k6 는 `X-Ratelimit-Limit` 처럼 정규화한다). */
export function header(res, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(res.headers || {})) {
    if (key.toLowerCase() === lower) return res.headers[key];
  }
  return undefined;
}

/** JSON 본문을 읽는다. 실패하면 null. */
export function json(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}

/** min 이상 max 미만의 무작위 실수 */
export function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

/** 사람처럼 1~3초 쉰다. */
export function thinkTime() {
  return randomBetween(1, 3);
}

/** 10진 실수 환경 변수(범위 확인). 없으면 기본값 */
export function decimalEnv(key, fallback, limit) {
  const raw = __ENV[key];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = String(raw).trim();
  const parsed = Number(value);
  if (!/^-?\d+(\.\d+)?$/.test(value) || Math.abs(parsed) > limit) {
    throw new Error(`환경 변수 ${key} 는 -${limit}~${limit} 사이의 10진수여야 합니다.`);
  }
  return parsed;
}

/** 양의 정수 환경 변수. 없으면 기본값 */
export function positiveIntEnv(key, fallback) {
  const raw = __ENV[key];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = String(raw).trim();
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`환경 변수 ${key} 는 양의 정수여야 합니다.`);
  }
  return Number(value);
}
