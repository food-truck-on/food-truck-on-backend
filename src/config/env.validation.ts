import { createECDH } from 'node:crypto';

export interface EnvironmentVariables {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  PORT: number;
  /** access token(HS256) 서명 키. 32자 이상 */
  JWT_ACCESS_SECRET: string;
  /** access token 만료 시간. 숫자 + 단위(s·m·h·d), 예: `1h` */
  JWT_ACCESS_EXPIRES_IN: string;
  /** refresh token 만료 일수 */
  REFRESH_TOKEN_TTL_DAYS: number;
  /** 카카오 REST API 키 */
  KAKAO_CLIENT_ID: string;
  /** 카카오 로그인 Client Secret */
  KAKAO_CLIENT_SECRET: string;
  /** 구글 OAuth 클라이언트 ID */
  GOOGLE_CLIENT_ID: string;
  /** 구글 OAuth 클라이언트 보안 비밀 */
  GOOGLE_CLIENT_SECRET: string;
  /** 인가 코드를 토큰으로 바꿀 때 쓰는 redirect_uri (프론트 `/login/callback` 주소). http·https URL */
  OAUTH_REDIRECT_URI: string;
  /** 손님 API(`/customer/*`) 요청 수 제한. IP 하나가 1분에 보낼 수 있는 요청 수(nearby·상세·알림 구독 합산). 양의 정수, 기본 60 */
  CUSTOMER_RATE_LIMIT_PER_MINUTE: number;
  /**
   * 서버 앞에서 믿을 프록시 수(Express `trust proxy`). 0 이상 정수, 기본 1(Render 같은 프록시 한 대 뒤).
   * 이 수만큼 `X-Forwarded-For` 오른쪽 주소를 건너뛰어 손님 IP 를 정한다. 0 이면 헤더를 무시하고 소켓 주소를 쓴다.
   * 실제보다 크게 잡으면 손님이 `X-Forwarded-For` 를 꾸며 IP 를 바꿀 수 있다.
   */
  TRUST_PROXY_HOPS: number;
  /** 웹 푸시 VAPID 공개키. base64url(패딩 없음), 디코드하면 65바이트(P-256 비압축 점). 손님 브라우저에 준다 */
  VAPID_PUBLIC_KEY: string;
  /** 웹 푸시 VAPID 개인키. base64url(패딩 없음), 디코드하면 32바이트. 공개키와 짝이어야 한다. 비밀 값 */
  VAPID_PRIVATE_KEY: string;
  /** 웹 푸시 VAPID subject(푸시 서비스가 연락할 곳). `mailto:` 주소 또는 https URL */
  VAPID_SUBJECT: string;
  /**
   * 브라우저에서 API 를 부를 수 있는 프론트 출처(origin) 목록. 쉼표로 구분한 값을 배열로 바꾼다.
   * 각 항목은 경로·끝 슬래시·쿼리 없는 http·https 출처(예: `https://food-truck-on.example`)여야 하고 `*` 는 받지 않는다.
   */
  CORS_ORIGINS: string[];
  /**
   * Swagger UI(`/api/docs`)·JSON 문서(`/api/docs-json`)·YAML 문서(`/api/docs-yaml`)를 열지 여부. `true`·`false` 만 받고(앞뒤 공백은 지움, 대소문자 구분),
   * 없거나 비어 있으면 false. 로컬에서만 켜고 운영(Render)에는 넣지 않는다.
   */
  SWAGGER_ENABLED: boolean;
  /**
   * 주변 오픈 알림 구독(NOTIFICATION-2) 보관 일수. 마지막 갱신(`updated_at`) 뒤 이 일수가 지나면 서버가 지운다
   * (SubscriptionRetentionService, 기동 후·24시간마다). 1~3650 정수, 기본 90.
   */
  NEARBY_SUBSCRIPTION_RETENTION_DAYS: number;
}

const DEFAULT_PORT = 3000;
const DEFAULT_JWT_ACCESS_EXPIRES_IN = '1h';
const DEFAULT_REFRESH_TOKEN_TTL_DAYS = 14;
const DEFAULT_CUSTOMER_RATE_LIMIT_PER_MINUTE = 60;
const DEFAULT_TRUST_PROXY_HOPS = 1;
/** Swagger 문서는 기본으로 닫는다(운영에 API 구조를 공개하지 않는다). */
const DEFAULT_SWAGGER_ENABLED = false;
const DEFAULT_NEARBY_SUBSCRIPTION_RETENTION_DAYS = 90;
/** 보관 일수 상한(약 10년). 너무 큰 값은 오타일 가능성이 높고, DB 날짜 계산 범위도 넘지 않게 막는다. */
const MAX_NEARBY_SUBSCRIPTION_RETENTION_DAYS = 3650;
/** HS256 키는 해시 출력(256bit) 이상이어야 무차별 대입에 버틴다. */
const JWT_ACCESS_SECRET_MIN_LENGTH = 32;
/** 단위가 없는 문자열은 jsonwebtoken 이 밀리초로 해석하므로 단위를 반드시 받는다. */
const EXPIRES_IN_PATTERN = /^[1-9]\d*[smhd]$/;
/** base64url 문자(패딩 `=` 없음). web-push 가 받는 형식과 같다. */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
/** web-push 가 요구하는 VAPID 키 길이(디코드 바이트): 공개키는 P-256 비압축 점, 개인키는 스칼라 */
const VAPID_PUBLIC_KEY_BYTES = 65;
const VAPID_PRIVATE_KEY_BYTES = 32;

function requireString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`환경 변수 ${key} 가 설정되지 않았습니다.`);
  }
  return value;
}

function parseJwtAccessSecret(config: Record<string, unknown>): string {
  const value = requireString(config, 'JWT_ACCESS_SECRET');
  if (value.length < JWT_ACCESS_SECRET_MIN_LENGTH) {
    throw new Error(
      `환경 변수 JWT_ACCESS_SECRET 은 ${JWT_ACCESS_SECRET_MIN_LENGTH}자 이상이어야 합니다.`,
    );
  }
  return value;
}

function parseHttpUrl(config: Record<string, unknown>, key: string): string {
  const value = requireString(config, key).trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`환경 변수 ${key} 는 http·https URL 이어야 합니다.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`환경 변수 ${key} 는 http·https URL 이어야 합니다.`);
  }
  return value;
}

/**
 * base64url 문자열을 디코드해 길이를 확인한다. 오류 메시지에 값(비밀일 수 있음)을 넣지 않는다.
 */
function parseBase64UrlKey(
  config: Record<string, unknown>,
  key: string,
  bytes: number,
): { value: string; decoded: Buffer } {
  const value = requireString(config, key).trim();
  if (!BASE64URL_PATTERN.test(value)) {
    throw new Error(
      `환경 변수 ${key} 는 base64url(패딩 없음) 문자열이어야 합니다. npx web-push generate-vapid-keys 로 만든 값을 넣으세요.`,
    );
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length !== bytes) {
    throw new Error(
      `환경 변수 ${key} 는 디코드하면 ${bytes}바이트여야 합니다. npx web-push generate-vapid-keys 로 만든 값을 넣으세요.`,
    );
  }
  return { value, decoded };
}

/**
 * VAPID 공개키·개인키. 형식·길이(web-push 와 같은 규칙)에 더해, 개인키로 계산한 공개키가
 * `VAPID_PUBLIC_KEY` 와 같은지 확인한다(짝이 안 맞으면 푸시 서비스가 발송을 거절한다).
 */
function parseVapidKeys(config: Record<string, unknown>): {
  publicKey: string;
  privateKey: string;
} {
  const publicKey = parseBase64UrlKey(
    config,
    'VAPID_PUBLIC_KEY',
    VAPID_PUBLIC_KEY_BYTES,
  );
  const privateKey = parseBase64UrlKey(
    config,
    'VAPID_PRIVATE_KEY',
    VAPID_PRIVATE_KEY_BYTES,
  );
  let derived: Buffer;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(privateKey.decoded);
    derived = ecdh.getPublicKey();
  } catch {
    throw new Error(
      '환경 변수 VAPID_PRIVATE_KEY 가 올바른 P-256 개인키가 아닙니다.',
    );
  }
  if (!derived.equals(publicKey.decoded)) {
    throw new Error(
      '환경 변수 VAPID_PUBLIC_KEY 와 VAPID_PRIVATE_KEY 가 한 쌍이 아닙니다. 같은 generate-vapid-keys 결과를 넣으세요.',
    );
  }
  return { publicKey: publicKey.value, privateKey: privateKey.value };
}

/** VAPID subject: `mailto:` 주소(`@` 포함) 또는 https URL. web-push 는 이 두 형식만 받는다. */
function parseVapidSubject(config: Record<string, unknown>): string {
  const value = requireString(config, 'VAPID_SUBJECT').trim();
  const message =
    '환경 변수 VAPID_SUBJECT 는 mailto: 주소(예: mailto:admin@example.com) 또는 https URL 이어야 합니다.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  const valid =
    (url.protocol === 'mailto:' && /^[^@\s]+@[^@\s]+$/.test(url.pathname)) ||
    (url.protocol === 'https:' && url.hostname !== '');
  if (!valid) {
    throw new Error(message);
  }
  return value;
}

/**
 * CORS 허용 출처 목록. 쉼표로 나누고 앞뒤 공백을 지우며 빈 항목은 버린다(1개 이상 필요).
 * 각 항목은 `new URL(v).origin === v` 인 http·https 출처여야 한다. 오류 메시지에 값을 넣지 않는다.
 */
function parseCorsOrigins(config: Record<string, unknown>): string[] {
  const raw = requireString(config, 'CORS_ORIGINS');
  const origins = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  if (origins.length === 0) {
    throw new Error('환경 변수 CORS_ORIGINS 가 설정되지 않았습니다.');
  }
  const message =
    '환경 변수 CORS_ORIGINS 는 쉼표로 구분한 http·https 출처(경로·끝 슬래시 없음, 예: https://food-truck-on.example)여야 하며 * 는 쓸 수 없습니다.';
  for (const origin of origins) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(message);
    }
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.origin !== origin
    ) {
      throw new Error(message);
    }
  }
  return origins;
}

function parsePort(value: unknown): number {
  if (value === undefined || value === '') {
    return DEFAULT_PORT;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('환경 변수 PORT 는 1~65535 사이의 정수여야 합니다.');
  }
  return port;
}

function parseExpiresIn(value: unknown): string {
  if (value === undefined || value === '') {
    return DEFAULT_JWT_ACCESS_EXPIRES_IN;
  }
  if (typeof value !== 'string' || !EXPIRES_IN_PATTERN.test(value.trim())) {
    throw new Error(
      '환경 변수 JWT_ACCESS_EXPIRES_IN 은 양의 정수 + 단위(s·m·h·d) 형식이어야 합니다. 예: 1h',
    );
  }
  return value.trim();
}

function parsePositiveInteger(
  key: string,
  value: unknown,
  defaultValue: number,
): number {
  if (value === undefined || value === '') {
    return defaultValue;
  }
  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (
    typeof parsed !== 'number' ||
    !Number.isSafeInteger(parsed) ||
    parsed <= 0
  ) {
    throw new Error(`환경 변수 ${key} 는 양의 정수여야 합니다.`);
  }
  return parsed;
}

/** 선택 양의 정수 + 상한. 없거나 빈 값이면 `defaultValue`. */
function parseBoundedPositiveInteger(
  key: string,
  value: unknown,
  defaultValue: number,
  max: number,
): number {
  const message = `환경 변수 ${key} 는 1~${max} 사이의 정수여야 합니다.`;
  let parsed: number;
  try {
    parsed = parsePositiveInteger(key, value, defaultValue);
  } catch {
    throw new Error(message);
  }
  if (parsed > max) {
    throw new Error(message);
  }
  return parsed;
}

function parseNonNegativeInteger(
  key: string,
  value: unknown,
  defaultValue: number,
): number {
  if (value === undefined || value === '') {
    return defaultValue;
  }
  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (
    typeof parsed !== 'number' ||
    !Number.isSafeInteger(parsed) ||
    parsed < 0
  ) {
    throw new Error(`환경 변수 ${key} 는 0 이상의 정수여야 합니다.`);
  }
  return parsed;
}

/**
 * 선택 불리언 값. 없거나 빈 값이면 `defaultValue`. 앞뒤 공백을 지운 값이 정확히 `true`·`false` 여야 한다
 * (대소문자 구분: `TRUE`·`1`·`yes` 같은 모호한 값은 오타일 수 있어 기동 시 에러로 막는다).
 */
function parseBoolean(
  key: string,
  value: unknown,
  defaultValue: boolean,
): boolean {
  if (value === undefined) {
    return defaultValue;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  const text = typeof value === 'string' ? value.trim() : undefined;
  if (text === '') {
    return defaultValue;
  }
  if (text === 'true') {
    return true;
  }
  if (text === 'false') {
    return false;
  }
  throw new Error(`환경 변수 ${key} 는 true 또는 false 여야 합니다.`);
}

export function validate(
  config: Record<string, unknown>,
): EnvironmentVariables & Record<string, unknown> {
  const vapid = parseVapidKeys(config);
  return {
    ...config,
    SUPABASE_URL: requireString(config, 'SUPABASE_URL'),
    SUPABASE_SERVICE_ROLE_KEY: requireString(
      config,
      'SUPABASE_SERVICE_ROLE_KEY',
    ),
    PORT: parsePort(config.PORT),
    JWT_ACCESS_SECRET: parseJwtAccessSecret(config),
    JWT_ACCESS_EXPIRES_IN: parseExpiresIn(config.JWT_ACCESS_EXPIRES_IN),
    REFRESH_TOKEN_TTL_DAYS: parsePositiveInteger(
      'REFRESH_TOKEN_TTL_DAYS',
      config.REFRESH_TOKEN_TTL_DAYS,
      DEFAULT_REFRESH_TOKEN_TTL_DAYS,
    ),
    KAKAO_CLIENT_ID: requireString(config, 'KAKAO_CLIENT_ID'),
    KAKAO_CLIENT_SECRET: requireString(config, 'KAKAO_CLIENT_SECRET'),
    GOOGLE_CLIENT_ID: requireString(config, 'GOOGLE_CLIENT_ID'),
    GOOGLE_CLIENT_SECRET: requireString(config, 'GOOGLE_CLIENT_SECRET'),
    OAUTH_REDIRECT_URI: parseHttpUrl(config, 'OAUTH_REDIRECT_URI'),
    CUSTOMER_RATE_LIMIT_PER_MINUTE: parsePositiveInteger(
      'CUSTOMER_RATE_LIMIT_PER_MINUTE',
      config.CUSTOMER_RATE_LIMIT_PER_MINUTE,
      DEFAULT_CUSTOMER_RATE_LIMIT_PER_MINUTE,
    ),
    TRUST_PROXY_HOPS: parseNonNegativeInteger(
      'TRUST_PROXY_HOPS',
      config.TRUST_PROXY_HOPS,
      DEFAULT_TRUST_PROXY_HOPS,
    ),
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: parseVapidSubject(config),
    CORS_ORIGINS: parseCorsOrigins(config),
    SWAGGER_ENABLED: parseBoolean(
      'SWAGGER_ENABLED',
      config.SWAGGER_ENABLED,
      DEFAULT_SWAGGER_ENABLED,
    ),
    NEARBY_SUBSCRIPTION_RETENTION_DAYS: parseBoundedPositiveInteger(
      'NEARBY_SUBSCRIPTION_RETENTION_DAYS',
      config.NEARBY_SUBSCRIPTION_RETENTION_DAYS,
      DEFAULT_NEARBY_SUBSCRIPTION_RETENTION_DAYS,
      MAX_NEARBY_SUBSCRIPTION_RETENTION_DAYS,
    ),
  };
}
