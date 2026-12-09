import { validate } from './env.validation.js';

describe('validate (환경 변수 검증)', () => {
  const base = {
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
    JWT_ACCESS_SECRET: 'dummy-jwt-secret-0123456789abcdef',
    KAKAO_CLIENT_ID: 'dummy-kakao-client-id',
    KAKAO_CLIENT_SECRET: 'dummy-kakao-client-secret',
    GOOGLE_CLIENT_ID: 'dummy-google-client-id',
    GOOGLE_CLIENT_SECRET: 'dummy-google-client-secret',
    OAUTH_REDIRECT_URI: 'http://localhost:5173/login/callback',
  };

  it('필수 값이 있으면 통과하고 선택 값의 기본값을 채운다', () => {
    const result = validate({ ...base });

    expect(result.SUPABASE_URL).toBe(base.SUPABASE_URL);
    expect(result.SUPABASE_SERVICE_ROLE_KEY).toBe(
      base.SUPABASE_SERVICE_ROLE_KEY,
    );
    expect(result.JWT_ACCESS_SECRET).toBe(base.JWT_ACCESS_SECRET);
    expect(result.PORT).toBe(3000);
    expect(result.JWT_ACCESS_EXPIRES_IN).toBe('1h');
    expect(result.REFRESH_TOKEN_TTL_DAYS).toBe(14);
  });

  it('PORT 문자열을 숫자로 바꾼다', () => {
    expect(validate({ ...base, PORT: '8080' }).PORT).toBe(8080);
  });

  it.each([
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'JWT_ACCESS_SECRET',
    'KAKAO_CLIENT_ID',
    'KAKAO_CLIENT_SECRET',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'OAUTH_REDIRECT_URI',
  ])('%s 가 없으면 에러를 던진다', (key) => {
    const config: Record<string, unknown> = { ...base };
    delete config[key];

    expect(() => validate(config)).toThrow(key);
  });

  it('필수 값이 빈 문자열이면 에러를 던진다', () => {
    expect(() => validate({ ...base, SUPABASE_URL: '  ' })).toThrow(
      'SUPABASE_URL',
    );
    expect(() => validate({ ...base, JWT_ACCESS_SECRET: '' })).toThrow(
      'JWT_ACCESS_SECRET',
    );
  });

  it('JWT_ACCESS_SECRET 이 32자 미만이면 에러를 던진다', () => {
    expect(() =>
      validate({ ...base, JWT_ACCESS_SECRET: 'a'.repeat(31) }),
    ).toThrow('JWT_ACCESS_SECRET 은 32자 이상');
  });

  it('JWT_ACCESS_SECRET 이 정확히 32자면 통과한다', () => {
    const secret = 'a'.repeat(32);
    expect(
      validate({ ...base, JWT_ACCESS_SECRET: secret }).JWT_ACCESS_SECRET,
    ).toBe(secret);
  });

  it('PORT 가 숫자가 아니면 에러를 던진다', () => {
    expect(() => validate({ ...base, PORT: 'abc' })).toThrow('PORT');
  });

  it('JWT_ACCESS_EXPIRES_IN 은 숫자 + 단위 형식을 받는다', () => {
    expect(
      validate({ ...base, JWT_ACCESS_EXPIRES_IN: '15m' }).JWT_ACCESS_EXPIRES_IN,
    ).toBe('15m');
  });

  it.each(['3600', '1 hour', '0h', 'abc'])(
    'JWT_ACCESS_EXPIRES_IN 이 %s 면 에러를 던진다',
    (value) => {
      expect(() => validate({ ...base, JWT_ACCESS_EXPIRES_IN: value })).toThrow(
        'JWT_ACCESS_EXPIRES_IN',
      );
    },
  );

  it('REFRESH_TOKEN_TTL_DAYS 문자열을 숫자로 바꾼다', () => {
    expect(
      validate({ ...base, REFRESH_TOKEN_TTL_DAYS: '30' })
        .REFRESH_TOKEN_TTL_DAYS,
    ).toBe(30);
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'REFRESH_TOKEN_TTL_DAYS 가 %s 면 에러를 던진다',
    (value) => {
      expect(() =>
        validate({ ...base, REFRESH_TOKEN_TTL_DAYS: value }),
      ).toThrow('REFRESH_TOKEN_TTL_DAYS');
    },
  );

  it('OAuth 값을 그대로 담는다', () => {
    const result = validate({ ...base });

    expect(result.KAKAO_CLIENT_ID).toBe(base.KAKAO_CLIENT_ID);
    expect(result.KAKAO_CLIENT_SECRET).toBe(base.KAKAO_CLIENT_SECRET);
    expect(result.GOOGLE_CLIENT_ID).toBe(base.GOOGLE_CLIENT_ID);
    expect(result.GOOGLE_CLIENT_SECRET).toBe(base.GOOGLE_CLIENT_SECRET);
    expect(result.OAUTH_REDIRECT_URI).toBe(base.OAUTH_REDIRECT_URI);
  });

  it('OAuth 값이 빈 문자열이면 에러를 던진다', () => {
    expect(() => validate({ ...base, KAKAO_CLIENT_SECRET: ' ' })).toThrow(
      'KAKAO_CLIENT_SECRET',
    );
  });

  it('OAUTH_REDIRECT_URI 는 https URL 도 받는다', () => {
    expect(
      validate({
        ...base,
        OAUTH_REDIRECT_URI: 'https://food-truck-on.example/login/callback',
      }).OAUTH_REDIRECT_URI,
    ).toBe('https://food-truck-on.example/login/callback');
  });

  it.each(['not-a-url', '/login/callback', 'ftp://example.com/callback'])(
    'OAUTH_REDIRECT_URI 가 %s 면 에러를 던진다',
    (value) => {
      expect(() => validate({ ...base, OAUTH_REDIRECT_URI: value })).toThrow(
        'OAUTH_REDIRECT_URI',
      );
    },
  );

  it('요청 수 제한·프록시 값이 없으면 기본값(60, 1)을 채운다', () => {
    const result = validate({ ...base });

    expect(result.CUSTOMER_RATE_LIMIT_PER_MINUTE).toBe(60);
    expect(result.TRUST_PROXY_HOPS).toBe(1);
  });

  it('빈 문자열도 기본값으로 본다', () => {
    const result = validate({
      ...base,
      CUSTOMER_RATE_LIMIT_PER_MINUTE: '',
      TRUST_PROXY_HOPS: '',
    });

    expect(result.CUSTOMER_RATE_LIMIT_PER_MINUTE).toBe(60);
    expect(result.TRUST_PROXY_HOPS).toBe(1);
  });

  it('CUSTOMER_RATE_LIMIT_PER_MINUTE 문자열을 숫자로 바꾼다', () => {
    expect(
      validate({ ...base, CUSTOMER_RATE_LIMIT_PER_MINUTE: ' 120 ' })
        .CUSTOMER_RATE_LIMIT_PER_MINUTE,
    ).toBe(120);
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'CUSTOMER_RATE_LIMIT_PER_MINUTE 가 %s 면 에러를 던진다',
    (value) => {
      expect(() =>
        validate({ ...base, CUSTOMER_RATE_LIMIT_PER_MINUTE: value }),
      ).toThrow('CUSTOMER_RATE_LIMIT_PER_MINUTE');
    },
  );

  it.each([
    ['0', 0],
    ['1', 1],
    ['2', 2],
  ])('TRUST_PROXY_HOPS 가 %s 면 %i 로 받는다', (value, expected) => {
    expect(
      validate({ ...base, TRUST_PROXY_HOPS: value }).TRUST_PROXY_HOPS,
    ).toBe(expected);
  });

  it.each(['-1', '1.5', 'abc', 'true'])(
    'TRUST_PROXY_HOPS 가 %s 면 에러를 던진다',
    (value) => {
      expect(() => validate({ ...base, TRUST_PROXY_HOPS: value })).toThrow(
        'TRUST_PROXY_HOPS 는 0 이상의 정수',
      );
    },
  );
});
