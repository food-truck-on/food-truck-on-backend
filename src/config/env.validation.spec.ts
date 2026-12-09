import { generateVAPIDKeys } from 'web-push';
import { validate } from './env.validation.js';

describe('validate (환경 변수 검증)', () => {
  // VAPID 키는 실행할 때마다 새로 만든다(개인키를 저장소에 두지 않는다).
  const vapid = generateVAPIDKeys();
  const base = {
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
    JWT_ACCESS_SECRET: 'dummy-jwt-secret-0123456789abcdef',
    KAKAO_CLIENT_ID: 'dummy-kakao-client-id',
    KAKAO_CLIENT_SECRET: 'dummy-kakao-client-secret',
    GOOGLE_CLIENT_ID: 'dummy-google-client-id',
    GOOGLE_CLIENT_SECRET: 'dummy-google-client-secret',
    OAUTH_REDIRECT_URI: 'http://localhost:5173/login/callback',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:admin@example.com',
    CORS_ORIGINS: 'http://localhost:5173',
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
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
    'CORS_ORIGINS',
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

  describe('VAPID', () => {
    it('web-push 로 만든 키 쌍과 subject 를 그대로 담는다', () => {
      const result = validate({ ...base });

      expect(result.VAPID_PUBLIC_KEY).toBe(vapid.publicKey);
      expect(result.VAPID_PRIVATE_KEY).toBe(vapid.privateKey);
      expect(result.VAPID_SUBJECT).toBe('mailto:admin@example.com');
    });

    it('앞뒤 공백은 지운다', () => {
      const result = validate({
        ...base,
        VAPID_PUBLIC_KEY: ` ${vapid.publicKey} `,
        VAPID_PRIVATE_KEY: `${vapid.privateKey}\n`,
      });

      expect(result.VAPID_PUBLIC_KEY).toBe(vapid.publicKey);
      expect(result.VAPID_PRIVATE_KEY).toBe(vapid.privateKey);
    });

    it.each([
      ['패딩(=)', (key: string) => `${key}=`],
      ['base64 문자(+)', (key: string) => `+${key.slice(1)}`],
      ['base64 문자(/)', (key: string) => `/${key.slice(1)}`],
      ['한 글자 모자람(64바이트)', (key: string) => key.slice(0, -2)],
      ['한 바이트 많음(66바이트)', (key: string) => `${key}AA`],
    ])('VAPID_PUBLIC_KEY 가 %s 면 에러를 던진다', (_label, mutate) => {
      expect(() =>
        validate({ ...base, VAPID_PUBLIC_KEY: mutate(vapid.publicKey) }),
      ).toThrow('VAPID_PUBLIC_KEY');
    });

    it.each([
      ['패딩(=)', (key: string) => `${key}=`],
      ['짧음(31바이트)', (key: string) => key.slice(0, -2)],
      ['김(33바이트)', (key: string) => `${key}AA`],
    ])('VAPID_PRIVATE_KEY 가 %s 면 에러를 던진다', (_label, mutate) => {
      expect(() =>
        validate({ ...base, VAPID_PRIVATE_KEY: mutate(vapid.privateKey) }),
      ).toThrow('VAPID_PRIVATE_KEY');
    });

    it('개인키가 0 이면(곡선 위 키가 아님) 에러를 던진다', () => {
      expect(() =>
        validate({
          ...base,
          VAPID_PRIVATE_KEY: Buffer.alloc(32).toString('base64url'),
        }),
      ).toThrow('VAPID_PRIVATE_KEY');
    });

    it('공개키와 개인키가 한 쌍이 아니면 에러를 던진다', () => {
      const other = generateVAPIDKeys();

      expect(() =>
        validate({ ...base, VAPID_PRIVATE_KEY: other.privateKey }),
      ).toThrow('한 쌍이 아닙니다');
    });

    it('오류 메시지에 키 값을 담지 않는다', () => {
      const badPrivate = `${vapid.privateKey}AA`;
      let message = '';
      try {
        validate({ ...base, VAPID_PRIVATE_KEY: badPrivate });
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toContain('VAPID_PRIVATE_KEY');
      expect(message).not.toContain(vapid.privateKey);
    });

    it.each([
      'mailto:admin@example.com',
      'https://food-truck-on.example',
      'https://food-truck-on.example/contact',
    ])('VAPID_SUBJECT 는 %s 를 받는다', (subject) => {
      expect(validate({ ...base, VAPID_SUBJECT: subject }).VAPID_SUBJECT).toBe(
        subject,
      );
    });

    it.each([
      'admin@example.com',
      'mailto:',
      'mailto:admin',
      'http://food-truck-on.example',
      'ftp://food-truck-on.example',
      'not a url',
    ])('VAPID_SUBJECT 가 %s 면 에러를 던진다', (subject) => {
      expect(() => validate({ ...base, VAPID_SUBJECT: subject })).toThrow(
        'VAPID_SUBJECT',
      );
    });
  });

  describe('SWAGGER_ENABLED', () => {
    it.each([
      ['없으면', undefined],
      ['빈 값이면', ''],
      ['공백뿐이면', '   '],
    ])('%s false 로 받는다(기본 닫힘)', (_label, value) => {
      expect(
        validate({ ...base, SWAGGER_ENABLED: value }).SWAGGER_ENABLED,
      ).toBe(false);
    });

    it.each([
      ['true', true],
      ['false', false],
      [' true ', true],
      [' false ', false],
    ])('%j 면 %s 로 받는다', (value, expected) => {
      expect(
        validate({ ...base, SWAGGER_ENABLED: value }).SWAGGER_ENABLED,
      ).toBe(expected);
    });

    it.each(['TRUE', 'True', '1', '0', 'yes', 'on', 'enabled'])(
      '%j 면 에러를 던진다',
      (value) => {
        expect(() => validate({ ...base, SWAGGER_ENABLED: value })).toThrow(
          'SWAGGER_ENABLED 는 true 또는 false',
        );
      },
    );
  });

  describe('NEARBY_SUBSCRIPTION_RETENTION_DAYS', () => {
    it.each([
      ['없으면', undefined],
      ['빈 값이면', ''],
    ])('%s 기본값 90 으로 받는다', (_label, value) => {
      expect(
        validate({ ...base, NEARBY_SUBSCRIPTION_RETENTION_DAYS: value })
          .NEARBY_SUBSCRIPTION_RETENTION_DAYS,
      ).toBe(90);
    });

    it.each([
      ['1', 1],
      [' 30 ', 30],
      ['90', 90],
      ['3650', 3650],
    ])('%j 면 %i 로 받는다', (value, expected) => {
      expect(
        validate({ ...base, NEARBY_SUBSCRIPTION_RETENTION_DAYS: value })
          .NEARBY_SUBSCRIPTION_RETENTION_DAYS,
      ).toBe(expected);
    });

    it.each(['0', '-1', '1.5', 'abc', '3651', '   '])(
      '%j 면 에러를 던진다',
      (value) => {
        expect(() =>
          validate({ ...base, NEARBY_SUBSCRIPTION_RETENTION_DAYS: value }),
        ).toThrow(
          'NEARBY_SUBSCRIPTION_RETENTION_DAYS 는 1~3650 사이의 정수여야 합니다.',
        );
      },
    );
  });

  describe('CORS_ORIGINS', () => {
    it('출처 하나를 배열로 담는다', () => {
      expect(validate({ ...base }).CORS_ORIGINS).toEqual([
        'http://localhost:5173',
      ]);
    });

    it('쉼표로 구분한 여러 출처를 받고 앞뒤 공백·빈 항목을 지운다', () => {
      expect(
        validate({
          ...base,
          CORS_ORIGINS:
            ' https://food-truck-on.example , http://localhost:5173,,https://admin.food-truck-on.example:8443 ',
        }).CORS_ORIGINS,
      ).toEqual([
        'https://food-truck-on.example',
        'http://localhost:5173',
        'https://admin.food-truck-on.example:8443',
      ]);
    });

    it.each(['', '   ', ',', ' , , '])(
      'CORS_ORIGINS 가 빈 값(%j)이면 에러를 던진다',
      (value) => {
        expect(() => validate({ ...base, CORS_ORIGINS: value })).toThrow(
          'CORS_ORIGINS',
        );
      },
    );

    it.each([
      ['*', '*'],
      ['* 섞임', 'https://food-truck-on.example,*'],
      ['경로 포함', 'https://food-truck-on.example/app'],
      ['끝 슬래시', 'https://food-truck-on.example/'],
      ['쿼리 포함', 'https://food-truck-on.example?x=1'],
      ['ftp', 'ftp://food-truck-on.example'],
      ['잘못된 URL', 'not a url'],
      ['스킴 없음', 'food-truck-on.example'],
      ['대문자 호스트', 'https://FOO.example'],
      ['기본 포트(:443)', 'https://x.example:443'],
      ['한글 IDN(punycode 아님)', 'https://한글.example'],
    ])('CORS_ORIGINS 가 %s 면 에러를 던진다', (_label, value) => {
      expect(() => validate({ ...base, CORS_ORIGINS: value })).toThrow(
        'CORS_ORIGINS',
      );
    });

    it('오류 메시지에 값을 담지 않는다', () => {
      const bad = 'https://secret-staging.food-truck-on.example/path';
      let message = '';
      try {
        validate({
          ...base,
          CORS_ORIGINS: `http://localhost:5173,${bad}`,
        });
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toContain('CORS_ORIGINS');
      expect(message).not.toContain('secret-staging');
      expect(message).not.toContain('localhost:5173');
    });
  });
});
