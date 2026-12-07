import { validate } from './env.validation.js';

describe('validate (환경 변수 검증)', () => {
  const base = {
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
  };

  it('필수 값이 있으면 통과하고 PORT 기본값 3000 을 채운다', () => {
    const result = validate({ ...base });

    expect(result.SUPABASE_URL).toBe(base.SUPABASE_URL);
    expect(result.SUPABASE_SERVICE_ROLE_KEY).toBe(
      base.SUPABASE_SERVICE_ROLE_KEY,
    );
    expect(result.PORT).toBe(3000);
  });

  it('PORT 문자열을 숫자로 바꾼다', () => {
    expect(validate({ ...base, PORT: '8080' }).PORT).toBe(8080);
  });

  it.each(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'])(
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
  });

  it('PORT 가 숫자가 아니면 에러를 던진다', () => {
    expect(() => validate({ ...base, PORT: 'abc' })).toThrow('PORT');
  });
});
