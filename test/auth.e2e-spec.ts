import { Test } from '@nestjs/testing';
import {
  INestApplication,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
  type OAuthProfile,
  type OAuthProviderClient,
} from '../src/auth/oauth/oauth-provider.client.js';
import { TokenService } from '../src/auth/token.service.js';
import type {
  AuthProvider,
  CreateUserInput,
  User,
} from '../src/users/user.model.js';
import { UsersRepository } from '../src/users/users.repository.js';

/** 실제 Supabase 대신 쓰는 메모리 저장소 (인증 흐름에 필요한 메서드만) */
class InMemoryUsersRepository {
  readonly users = new Map<number, User>();
  private nextId = 1;

  findById(id: number): Promise<User | null> {
    return Promise.resolve(this.users.get(id) ?? null);
  }

  findByProvider(
    provider: AuthProvider,
    providerId: string,
  ): Promise<User | null> {
    for (const user of this.users.values()) {
      if (user.provider === provider && user.providerId === providerId) {
        return Promise.resolve(user);
      }
    }
    return Promise.resolve(null);
  }

  create(input: CreateUserInput): Promise<User> {
    while (this.users.has(this.nextId)) {
      this.nextId += 1;
    }
    const user: User = {
      id: this.nextId,
      ...input,
      refreshTokenHash: null,
      refreshTokenExpiresAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.users.set(user.id, user);
    return Promise.resolve(user);
  }

  setRefreshToken(id: number, hash: string, expiresAt: Date): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      this.users.set(id, {
        ...user,
        refreshTokenHash: hash,
        refreshTokenExpiresAt: expiresAt,
      });
    }
    return Promise.resolve();
  }

  rotateRefreshToken(
    oldHash: string,
    newHash: string,
    newExpiresAt: Date,
  ): Promise<User | null> {
    for (const user of this.users.values()) {
      if (
        user.refreshTokenHash === oldHash &&
        user.refreshTokenExpiresAt !== null &&
        user.refreshTokenExpiresAt.getTime() > Date.now()
      ) {
        const updated = {
          ...user,
          refreshTokenHash: newHash,
          refreshTokenExpiresAt: newExpiresAt,
        };
        this.users.set(user.id, updated);
        return Promise.resolve(updated);
      }
    }
    return Promise.resolve(null);
  }

  clearRefreshToken(id: number): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      this.users.set(id, {
        ...user,
        refreshTokenHash: null,
        refreshTokenExpiresAt: null,
      });
    }
    return Promise.resolve();
  }
}

/** 인가 코드 → 프로필 표로 답하는 가짜 제공자. 실제 카카오·구글에 접속하지 않는다. */
class FakeOAuthClient implements OAuthProviderClient {
  readonly profiles = new Map<string, OAuthProfile>();
  failWithServerError = false;

  getProfile(code: string): Promise<OAuthProfile> {
    if (this.failWithServerError) {
      return Promise.reject(new InternalServerErrorException());
    }
    const profile = this.profiles.get(code);
    return profile
      ? Promise.resolve(profile)
      : Promise.reject(
          new UnauthorizedException(
            '인가 코드가 유효하지 않거나 이미 사용되었습니다.',
          ),
        );
  }
}

const unauthorizedBody = {
  error: { code: 'UNAUTHORIZED', message: expect.any(String) },
};

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let tokens: TokenService;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;

  /** 사용자 1명을 넣고 그 사용자의 refresh token 원문을 돌려준다. */
  function seedUser(id: number): string {
    const issued = tokens.generateRefreshToken();
    users.users.set(id, {
      id,
      provider: 'kakao',
      providerId: `kakao-${id}`,
      nickname: `사장님 ${id}`,
      refreshTokenHash: issued.hash,
      refreshTokenExpiresAt: issued.expiresAt,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return issued.token;
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(OAUTH_CLIENTS)
      .useValue(oauth)
      .compile();

    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    tokens = app.get(TokenService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    users.users.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  describe('POST /api/v1/auth/social', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    function socialLogin(body: object) {
      return request(app.getHttpServer())
        .post('/api/v1/auth/social')
        .send(body);
    }

    it('처음 로그인하면 200, is_new_user true 와 명세 형식의 응답을 돌려준다', async () => {
      oauth.kakao.profiles.set('kakao-code', {
        providerId: '1234567890',
        nickname: '붕어빵 사장',
      });

      const res = await socialLogin({
        provider: 'kakao',
        provider_token: 'kakao-code',
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        access_token: expect.any(String),
        refresh_token: expect.any(String),
        user: { id: expect.any(Number), nickname: '붕어빵 사장' },
        is_new_user: true,
      });
      const userId = res.body.user.id as number;
      await expect(
        tokens.verifyAccessToken(res.body.access_token as string),
      ).resolves.toBe(userId);
      expect(users.users.get(userId)).toMatchObject({
        provider: 'kakao',
        providerId: '1234567890',
        refreshTokenHash: tokens.hashRefreshToken(
          res.body.refresh_token as string,
        ),
      });
    });

    it('이미 가입한 사용자면 200, is_new_user false, 기존 id·닉네임을 돌려준다', async () => {
      seedUser(7);
      oauth.kakao.profiles.set('kakao-code', {
        providerId: 'kakao-7',
        nickname: '바뀐 닉네임',
      });

      const res = await socialLogin({
        provider: 'kakao',
        provider_token: 'kakao-code',
      });

      expect(res.status).toBe(200);
      expect(res.body.is_new_user).toBe(false);
      expect(res.body.user).toEqual({ id: 7, nickname: '사장님 7' });
      expect(users.users.size).toBe(1);
    });

    it('google 로도 로그인한다', async () => {
      oauth.google.profiles.set('google-code', {
        providerId: 'google-sub-1',
        nickname: '타코 사장',
      });

      const res = await socialLogin({
        provider: 'google',
        provider_token: 'google-code',
      });

      expect(res.status).toBe(200);
      expect(res.body.is_new_user).toBe(true);
      expect(res.body.user.nickname).toBe('타코 사장');
    });

    it.each([
      {},
      { provider: 'naver', provider_token: 'code' },
      { provider: 'KAKAO', provider_token: 'code' },
      { provider: 'kakao' },
      { provider: 'kakao', provider_token: '' },
      { provider: 'kakao', provider_token: 123 },
      { provider: 'kakao', provider_token: 'a'.repeat(2049) },
    ])(
      'provider 가 kakao·google 이 아니거나 provider_token 이 비었거나 형식이 틀리면 400 (%o)',
      async (body) => {
        const res = await socialLogin(body);

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: { code: 'BAD_REQUEST', message: expect.any(String) },
        });
      },
    );

    it('인가 코드가 무효이거나 이미 사용됐으면 401 공통 형식', async () => {
      const res = await socialLogin({
        provider: 'kakao',
        provider_token: 'invalid-code',
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
      expect(users.users.size).toBe(0);
    });

    it('제공자 장애면 500 INTERNAL_SERVER_ERROR 공통 형식', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      oauth.google.failWithServerError = true;

      const res = await socialLogin({
        provider: 'google',
        provider_token: 'google-code',
      });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: expect.any(String),
        },
      });
    });

    it('발급된 access token 으로 로그아웃(204), refresh token 으로 재발급(200)이 된다', async () => {
      oauth.kakao.profiles.set('code-a', {
        providerId: 'kakao-a',
        nickname: 'A',
      });
      oauth.kakao.profiles.set('code-b', {
        providerId: 'kakao-b',
        nickname: 'B',
      });
      const a = await socialLogin({
        provider: 'kakao',
        provider_token: 'code-a',
      }).expect(200);
      const b = await socialLogin({
        provider: 'kakao',
        provider_token: 'code-b',
      }).expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: a.body.refresh_token })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${b.body.access_token}`)
        .expect(204);
      const afterLogout = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: b.body.refresh_token });
      expect(afterLogout.status).toBe(401);
    });

    it('같은 계정으로 다시 로그인하면 이전에 받은 refresh token 은 401', async () => {
      oauth.kakao.profiles.set('code-1', {
        providerId: 'kakao-same',
        nickname: '사장',
      });
      oauth.kakao.profiles.set('code-2', {
        providerId: 'kakao-same',
        nickname: '사장',
      });
      const first = await socialLogin({
        provider: 'kakao',
        provider_token: 'code-1',
      }).expect(200);
      const second = await socialLogin({
        provider: 'kakao',
        provider_token: 'code-2',
      }).expect(200);

      expect(second.body.user.id).toBe(first.body.user.id);
      expect(second.body.is_new_user).toBe(false);

      const oldRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: first.body.refresh_token });
      expect(oldRes.status).toBe(401);
      expect(oldRes.body).toEqual(unauthorizedBody);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: second.body.refresh_token })
        .expect(200);
    });
  });

  describe('POST /api/v1/auth/refresh', () => {
    it('유효한 refresh token 이면 200 과 새 토큰 쌍을 돌려준다', async () => {
      const refreshToken = seedUser(1);

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: refreshToken });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        access_token: expect.any(String),
        refresh_token: expect.any(String),
      });
      expect(res.body.refresh_token).not.toBe(refreshToken);
      await expect(
        tokens.verifyAccessToken(res.body.access_token as string),
      ).resolves.toBe(1);
    });

    it('이미 교체된 refresh token 을 다시 쓰면 401', async () => {
      const refreshToken = seedUser(1);
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: refreshToken })
        .expect(200);

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: refreshToken });

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it('잘못된 refresh token 이면 401 UNAUTHORIZED 공통 형식', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: 'invalid-token' });

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it.each([
      {},
      { refresh_token: '' },
      { refresh_token: 123 },
      { refresh_token: 'a'.repeat(129) },
    ])(
      'refresh_token 이 없거나 문자열이 아니거나 128자를 넘으면 400 BAD_REQUEST (%o)',
      async (body) => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/refresh')
          .send(body);

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: { code: 'BAD_REQUEST', message: expect.any(String) },
        });
      },
    );
  });

  describe('POST /api/v1/auth/logout', () => {
    it('Authorization 헤더가 없으면 401', async () => {
      const res = await request(app.getHttpServer()).post(
        '/api/v1/auth/logout',
      );

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it('유효하지 않은 access token 이면 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', 'Bearer invalid.token.value');

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it('정상이면 204 본문 없음, 이후 그 refresh token 으로 재발급하면 401', async () => {
      const refreshToken = seedUser(2);
      const accessToken = await tokens.signAccessToken(2);

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(users.users.get(2)?.refreshTokenHash).toBeNull();

      const refreshRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: refreshToken });

      expect(refreshRes.status).toBe(401);
      expect(refreshRes.body).toEqual(unauthorizedBody);
    });
  });

  it('Swagger 문서에 social·refresh·logout 경로가 있고 logout 은 Bearer 인증을 쓴다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    expect(res.body.paths).toHaveProperty('/api/v1/auth/social');
    expect(res.body.paths['/api/v1/auth/social'].post.security).toBeUndefined();
    expect(
      Object.keys(res.body.paths['/api/v1/auth/social'].post.responses).sort(),
    ).toEqual(['200', '400', '401', '500']);
    expect(res.body.paths).toHaveProperty('/api/v1/auth/refresh');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/logout');
    expect(res.body.paths['/api/v1/auth/logout'].post.security).toEqual([
      { bearer: [] },
    ]);
    expect(res.body.paths['/api/v1/auth/logout'].post.responses).toHaveProperty(
      '204',
    );
  });
});
