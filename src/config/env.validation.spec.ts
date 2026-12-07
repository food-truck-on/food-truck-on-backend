import { validate } from './env.validation.js';

describe('validate (환경 변수 검증)', () => {
  const base = {
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
    JWT_ACCESS_SECRET: 'dummy-jwt-secret-0123456789abcdef',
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

  it.each(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'JWT_ACCESS_SECRET'])(
    '%s 가 없으면 에러를 던진다',
    (key) => {
      const config: Record<string, unknown> = { ...base };
      delete config[key];

      expect(() => validate(config)).toThrow(key);
    },
  );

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
});
