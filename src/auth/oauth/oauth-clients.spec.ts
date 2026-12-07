import {
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GOOGLE_TOKEN_URL,
  GOOGLE_USER_INFO_URL,
  GoogleOAuthClient,
} from './google-oauth.client.js';
import {
  KAKAO_TOKEN_URL,
  KAKAO_USER_INFO_URL,
  KakaoOAuthClient,
} from './kakao-oauth.client.js';
import { createOAuthClients } from './oauth-clients.provider.js';
import {
  DEFAULT_NICKNAME,
  type FetchFn,
  type OAuthClientOptions,
} from './oauth-http.client.js';
import type { OAuthProviderClient } from './oauth-provider.client.js';

const SECRET_DETAIL = 'provider-secret-detail';
const PROVIDER_ACCESS_TOKEN = 'provider-access-token';

type Reply = Response | Error;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/** 요청 본문(URLSearchParams)을 객체로 */
function formOf(init: RequestInit | undefined): Record<string, string> {
  expect(init?.body).toBeInstanceOf(URLSearchParams);
  return Object.fromEntries(init?.body as URLSearchParams);
}

/** URL 별로 정해 둔 응답을 돌려주고 호출을 기록하는 가짜 fetch */
function fakeFetch(replies: Record<string, Reply>) {
  const fetchFn = vi.fn(
    (input: string | URL | Request, _init?: RequestInit) => {
      const reply = replies[urlOf(input)];
      if (reply === undefined) {
        return Promise.reject(new Error(`예상하지 못한 URL: ${urlOf(input)}`));
      }
      return reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve(reply);
    },
  );
  return fetchFn;
}

const options: Omit<OAuthClientOptions, 'fetch'> = {
  clientId: 'client-id-123',
  clientSecret: 'client-secret-456',
  redirectUri: 'http://localhost:5173/login/callback',
};

interface ProviderCase {
  name: string;
  tokenUrl: string;
  userInfoUrl: string;
  create: (fetchFn: FetchFn) => OAuthProviderClient;
  userInfo: unknown;
  expected: { providerId: string; nickname: string };
  withoutNickname: unknown;
  withoutId: unknown;
}

const cases: ProviderCase[] = [
  {
    name: 'kakao',
    tokenUrl: KAKAO_TOKEN_URL,
    userInfoUrl: KAKAO_USER_INFO_URL,
    create: (fetchFn) => new KakaoOAuthClient({ ...options, fetch: fetchFn }),
    userInfo: {
      id: 1234567890,
      kakao_account: { profile: { nickname: '  붕어빵 사장  ' } },
      properties: { nickname: '다른 닉네임' },
    },
    expected: { providerId: '1234567890', nickname: '붕어빵 사장' },
    withoutNickname: { id: 1234567890, kakao_account: { profile: {} } },
    withoutId: { kakao_account: { profile: { nickname: 'n' } } },
  },
  {
    name: 'google',
    tokenUrl: GOOGLE_TOKEN_URL,
    userInfoUrl: GOOGLE_USER_INFO_URL,
    create: (fetchFn) => new GoogleOAuthClient({ ...options, fetch: fetchFn }),
    userInfo: {
      sub: '109876543210',
      name: '타코 사장',
      email: 'x@example.com',
    },
    expected: { providerId: '109876543210', nickname: '타코 사장' },
    withoutNickname: { sub: '109876543210', name: '   ' },
    withoutId: { name: '타코 사장' },
  },
];

describe.each(cases)('$name OAuth 클라이언트', (c) => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  let warnLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorLog = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnLog = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function okToken(): Response {
    return json(200, {
      access_token: PROVIDER_ACCESS_TOKEN,
      token_type: 'bearer',
    });
  }

  async function errorOf(
    fetchFn: FetchFn,
    code = 'auth-code',
  ): Promise<unknown> {
    return c
      .create(fetchFn)
      .getProfile(code)
      .catch((e: unknown) => e);
  }

  function expectNoLeak(error: unknown): void {
    expect(
      JSON.stringify((error as UnauthorizedException).getResponse()),
    ).not.toContain(SECRET_DETAIL);
    expect((error as Error).message).not.toContain(SECRET_DETAIL);
  }

  it('인가 코드를 토큰으로 바꾸고 사용자 정보를 읽어 프로필을 돌려준다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: json(200, c.userInfo),
    });

    await expect(c.create(fetchFn).getProfile('auth-code')).resolves.toEqual(
      c.expected,
    );
  });

  it('토큰 요청은 form-urlencoded POST 로 client_id·secret·redirect_uri·code 를 보낸다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: json(200, c.userInfo),
    });

    await c.create(fetchFn).getProfile('auth-code');

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(c.tokenUrl);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toMatch(
      /^application\/x-www-form-urlencoded/,
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(formOf(init)).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client-id-123',
      client_secret: 'client-secret-456',
      redirect_uri: 'http://localhost:5173/login/callback',
      code: 'auth-code',
    });
  });

  it('사용자 정보는 받은 access token 을 Bearer 로 붙여 GET 한다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: json(200, c.userInfo),
    });

    await c.create(fetchFn).getProfile('auth-code');

    const [url, init] = fetchFn.mock.calls[1] as [string, RequestInit];
    expect(url).toBe(c.userInfoUrl);
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${PROVIDER_ACCESS_TOKEN}`,
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it(`닉네임이 없거나 비어 있으면 기본값(${DEFAULT_NICKNAME})을 쓴다`, async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: json(200, c.withoutNickname),
    });

    await expect(c.create(fetchFn).getProfile('auth-code')).resolves.toEqual({
      providerId: c.expected.providerId,
      nickname: DEFAULT_NICKNAME,
    });
  });

  it.each(['invalid_grant', 'invalid_request', undefined])(
    '토큰 교환이 400(error=%s)이면 고정 문구의 401, 제공자 원문은 노출하지 않는다',
    async (errorCode) => {
      const fetchFn = fakeFetch({
        [c.tokenUrl]: json(400, {
          error: errorCode,
          error_description: SECRET_DETAIL,
        }),
      });

      const error = await errorOf(fetchFn);

      expect(error).toBeInstanceOf(UnauthorizedException);
      expectNoLeak(error);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    },
  );

  it('토큰 교환이 401(error=invalid_grant)이어도 인가 코드 문제이므로 401', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: json(401, {
        error: 'invalid_grant',
        error_description: SECRET_DETAIL,
      }),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expectNoLeak(error);
  });

  it('토큰 교환 오류의 error_code(예: KOE303)는 로그에 남기고 error_description 은 남기지 않는다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: json(400, {
        error: 'invalid_grant',
        error_code: 'KOE303',
        error_description: SECRET_DETAIL,
      }),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(UnauthorizedException);
    const logged = JSON.stringify(warnLog.mock.calls);
    expect(logged).toContain('error=invalid_grant');
    expect(logged).toContain('error_code=KOE303');
    expect(logged).not.toContain(SECRET_DETAIL);
  });

  it('서버 설정 오류(500)의 에러 로그에도 error_code 를 남긴다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: json(401, {
        error: 'invalid_client',
        error_code: 'KOE010',
        error_description: SECRET_DETAIL,
      }),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).toContain('error=invalid_client');
    expect(logged).toContain('error_code=KOE010');
    expect(logged).not.toContain(SECRET_DETAIL);
  });

  it.each([
    ['공백 포함 문장', `bad code ${SECRET_DETAIL}`],
    ['64자 초과', 'A'.repeat(65)],
    ['숫자', 303],
  ])(
    '코드 모양이 아닌 error_code(%s)는 로그에 남기지 않는다',
    async (_label, providerCode) => {
      const fetchFn = fakeFetch({
        [c.tokenUrl]: json(400, {
          error: 'invalid_grant',
          error_code: providerCode,
        }),
      });

      const error = await errorOf(fetchFn);

      expect(error).toBeInstanceOf(UnauthorizedException);
      const logged = JSON.stringify(warnLog.mock.calls);
      expect(logged).toContain('error=invalid_grant');
      expect(logged).not.toContain('error_code=');
    },
  );

  it('토큰 교환 4xx 본문이 JSON 이 아니어도 401', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: new Response(`<html>${SECRET_DETAIL}</html>`, {
        status: 400,
      }),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expectNoLeak(error);
  });

  it.each([
    [401, 'invalid_client'],
    [400, 'unauthorized_client'],
    [400, 'redirect_uri_mismatch'],
  ])(
    '토큰 교환 %i %s 는 서버 설정 문제이므로 500',
    async (status, errorCode) => {
      const fetchFn = fakeFetch({
        [c.tokenUrl]: json(status, {
          error: errorCode,
          error_description: SECRET_DETAIL,
        }),
      });

      const error = await errorOf(fetchFn);

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expectNoLeak(error);
      expect(errorLog).toHaveBeenCalled();
    },
  );

  it.each([500, 502, 503])('토큰 교환이 %i 이면 500', async (status) => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: json(status, {
        error: 'server_error',
        message: SECRET_DETAIL,
      }),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expectNoLeak(error);
  });

  it('네트워크 오류면 500 이고 오류 원문은 로그에만 남는다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: new TypeError(`fetch failed ${SECRET_DETAIL}`),
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expectNoLeak(error);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('fetch failed');
  });

  it('제한 시간 안에 응답이 없으면(타임아웃) 500', async () => {
    const hanging: FetchFn = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    const client =
      c.name === 'kakao'
        ? new KakaoOAuthClient({ ...options, fetch: hanging, timeoutMs: 20 })
        : new GoogleOAuthClient({ ...options, fetch: hanging, timeoutMs: 20 });

    const error = await client.getProfile('auth-code').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('TimeoutError');
  });

  it.each([
    ['access_token 없음', json(200, { token_type: 'bearer' })],
    ['JSON 아님', new Response('not-json', { status: 200 })],
    ['배열', json(200, [PROVIDER_ACCESS_TOKEN])],
  ])('토큰 응답 형식이 이상하면(%s) 500', async (_label, reply) => {
    const fetchFn = fakeFetch({ [c.tokenUrl]: reply });

    await expect(errorOf(fetchFn)).resolves.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it.each([401, 403, 500])(
    '사용자 정보 조회가 %i 이면 500 (방금 받은 토큰 거절은 사용자가 고칠 수 없는 문제)',
    async (status) => {
      const fetchFn = fakeFetch({
        [c.tokenUrl]: okToken(),
        [c.userInfoUrl]: json(status, { msg: SECRET_DETAIL }),
      });

      const error = await errorOf(fetchFn);

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expectNoLeak(error);
    },
  );

  it('사용자 정보 조회 실패 시 읽지 않은 응답 본문을 취소한다', async () => {
    const failed = json(500, { msg: SECRET_DETAIL });
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: failed,
    });

    const error = await errorOf(fetchFn);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(failed.bodyUsed).toBe(true);
  });

  it('본문 취소가 실패해도 원래대로 500', async () => {
    const failed = json(500, {});
    vi.spyOn(failed.body as ReadableStream, 'cancel').mockRejectedValue(
      new Error('cancel failed'),
    );
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: failed,
    });

    await expect(errorOf(fetchFn)).resolves.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('사용자 정보 조회 중 네트워크 오류면 500', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: new TypeError('fetch failed'),
    });

    await expect(errorOf(fetchFn)).resolves.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it.each([
    ['id 없음', () => json(200, c.withoutId)],
    ['JSON 아님', () => new Response('<html>', { status: 200 })],
    ['null', () => json(200, null)],
  ])('사용자 정보 형식이 이상하면(%s) 500', async (_label, reply) => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: reply(),
    });

    await expect(errorOf(fetchFn)).resolves.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('로그에 인가 코드·client secret·제공자 토큰을 남기지 않는다', async () => {
    const fetchFn = fakeFetch({
      [c.tokenUrl]: okToken(),
      [c.userInfoUrl]: json(500, {}),
    });

    await errorOf(fetchFn, 'secret-auth-code');

    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain('secret-auth-code');
    expect(logged).not.toContain('client-secret-456');
    expect(logged).not.toContain(PROVIDER_ACCESS_TOKEN);
  });
});

describe('KakaoOAuthClient 세부 규칙', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function clientReturning(userInfo: unknown): KakaoOAuthClient {
    return new KakaoOAuthClient({
      ...options,
      fetch: fakeFetch({
        [KAKAO_TOKEN_URL]: json(200, { access_token: 't' }),
        [KAKAO_USER_INFO_URL]: json(200, userInfo),
      }),
    });
  }

  it('kakao_account.profile.nickname 이 없으면 properties.nickname 을 쓴다', async () => {
    await expect(
      clientReturning({ id: 1, properties: { nickname: '떡볶이' } }).getProfile(
        'c',
      ),
    ).resolves.toEqual({ providerId: '1', nickname: '떡볶이' });
  });

  it('문자열 숫자 id 도 받는다', async () => {
    await expect(
      clientReturning({ id: '42' }).getProfile('c'),
    ).resolves.toEqual({ providerId: '42', nickname: DEFAULT_NICKNAME });
  });

  it.each([0, -1, 1.5, 'abc', ''])('id 가 %o 면 500', async (id) => {
    await expect(
      clientReturning({ id }).getProfile('c'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe('createOAuthClients', () => {
  it('환경 변수로 provider 별 클라이언트를 만든다', async () => {
    const config = new ConfigService({
      KAKAO_CLIENT_ID: 'kakao-id',
      KAKAO_CLIENT_SECRET: 'kakao-secret',
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: 'google-secret',
      OAUTH_REDIRECT_URI: 'https://app.example/login/callback',
    });
    const fetchFn = fakeFetch({
      [KAKAO_TOKEN_URL]: json(200, { access_token: 'k' }),
      [KAKAO_USER_INFO_URL]: json(200, { id: 7 }),
      [GOOGLE_TOKEN_URL]: json(200, { access_token: 'g' }),
      [GOOGLE_USER_INFO_URL]: json(200, { sub: 'g-7' }),
    });

    const clients = createOAuthClients(config as never, fetchFn);
    await clients.kakao.getProfile('kakao-code');
    await clients.google.getProfile('google-code');

    expect(clients.kakao).toBeInstanceOf(KakaoOAuthClient);
    expect(clients.google).toBeInstanceOf(GoogleOAuthClient);
    const bodies = fetchFn.mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => formOf(init));
    expect(bodies[0]).toMatchObject({
      client_id: 'kakao-id',
      client_secret: 'kakao-secret',
      redirect_uri: 'https://app.example/login/callback',
      code: 'kakao-code',
    });
    expect(bodies[1]).toMatchObject({
      client_id: 'google-id',
      client_secret: 'google-secret',
      redirect_uri: 'https://app.example/login/callback',
      code: 'google-code',
    });
  });
});
