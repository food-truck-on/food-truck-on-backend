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
  /** 손님 API(`/customer/*`) 요청 수 제한. IP 하나가 1분에 보낼 수 있는 요청 수(nearby·상세 합산). 양의 정수, 기본 60 */
  CUSTOMER_RATE_LIMIT_PER_MINUTE: number;
  /**
   * 서버 앞에서 믿을 프록시 수(Express `trust proxy`). 0 이상 정수, 기본 1(Railway 같은 프록시 한 대 뒤).
   * 이 수만큼 `X-Forwarded-For` 오른쪽 주소를 건너뛰어 손님 IP 를 정한다. 0 이면 헤더를 무시하고 소켓 주소를 쓴다.
   * 실제보다 크게 잡으면 손님이 `X-Forwarded-For` 를 꾸며 IP 를 바꿀 수 있다.
   */
  TRUST_PROXY_HOPS: number;
}

const DEFAULT_PORT = 3000;
const DEFAULT_JWT_ACCESS_EXPIRES_IN = '1h';
const DEFAULT_REFRESH_TOKEN_TTL_DAYS = 14;
const DEFAULT_CUSTOMER_RATE_LIMIT_PER_MINUTE = 60;
const DEFAULT_TRUST_PROXY_HOPS = 1;
/** HS256 키는 해시 출력(256bit) 이상이어야 무차별 대입에 버틴다. */
const JWT_ACCESS_SECRET_MIN_LENGTH = 32;
/** 단위가 없는 문자열은 jsonwebtoken 이 밀리초로 해석하므로 단위를 반드시 받는다. */
const EXPIRES_IN_PATTERN = /^[1-9]\d*[smhd]$/;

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

export function validate(
  config: Record<string, unknown>,
): EnvironmentVariables & Record<string, unknown> {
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
  };
}
