import { Test } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
} from '../src/auth/oauth/oauth-provider.client.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';

const unauthorizedBody = {
  error: { code: 'UNAUTHORIZED', message: expect.any(String) },
};

describe('Users (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;

  function socialLogin(code: string) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: code })
      .expect(200);
  }

  function withdraw(authorization?: string) {
    const req = request(app.getHttpServer()).delete('/api/v1/users/me');
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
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
    setupApp(app, { swaggerEnabled: true });
    await app.init();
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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('DELETE /api/v1/users/me', () => {
    it('탈퇴하면 204 본문 없음, 사용자 행이 지워지고 같은 토큰은 모두 401', async () => {
      oauth.kakao.profiles.set('code-1', {
        providerId: 'kakao-withdraw',
        nickname: '붕어빵 사장',
      });
      const login = await socialLogin('code-1');
      const userId = login.body.user.id as number;
      const bearer = `Bearer ${login.body.access_token as string}`;

      const res = await withdraw(bearer);

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(users.users.has(userId)).toBe(false);

      const again = await withdraw(bearer);
      expect(again.status).toBe(401);
      expect(again.body).toEqual(unauthorizedBody);

      const refreshRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: login.body.refresh_token });
      expect(refreshRes.status).toBe(401);
      expect(refreshRes.body).toEqual(unauthorizedBody);

      const logoutRes = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', bearer);
      expect(logoutRes.status).toBe(401);
      expect(logoutRes.body).toEqual(unauthorizedBody);
    });

    it('다른 사용자의 데이터는 지우지 않는다', async () => {
      oauth.kakao.profiles.set('code-a', { providerId: 'a', nickname: 'A' });
      oauth.kakao.profiles.set('code-b', { providerId: 'b', nickname: 'B' });
      const a = await socialLogin('code-a');
      const b = await socialLogin('code-b');

      await withdraw(`Bearer ${a.body.access_token as string}`).expect(204);

      expect(users.users.has(b.body.user.id as number)).toBe(true);
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: b.body.refresh_token })
        .expect(200);
    });

    it('탈퇴 후 같은 계정으로 다시 로그인하면 새 사용자로 가입된다', async () => {
      oauth.kakao.profiles.set('code-1', {
        providerId: 'kakao-rejoin',
        nickname: '사장',
      });
      oauth.kakao.profiles.set('code-2', {
        providerId: 'kakao-rejoin',
        nickname: '사장',
      });
      const first = await socialLogin('code-1');
      await withdraw(`Bearer ${first.body.access_token as string}`).expect(204);

      const second = await socialLogin('code-2');

      expect(second.body.is_new_user).toBe(true);
      expect(second.body.user.id).not.toBe(first.body.user.id);
    });

    it('Authorization 헤더가 없으면 401', async () => {
      const res = await withdraw();

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it('유효하지 않은 access token 이면 401', async () => {
      const res = await withdraw('Bearer invalid.token.value');

      expect(res.status).toBe(401);
      expect(res.body).toEqual(unauthorizedBody);
    });

    it('삭제 중 DB 오류면 500 INTERNAL_SERVER_ERROR 공통 형식', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      oauth.kakao.profiles.set('code-1', { providerId: 'x', nickname: 'X' });
      const login = await socialLogin('code-1');
      vi.spyOn(users, 'delete').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await withdraw(`Bearer ${login.body.access_token as string}`);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'INTERNAL_SERVER_ERROR', message: expect.any(String) },
      });
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  it('Swagger 문서에 DELETE /api/v1/users/me 가 Bearer 인증·204·401·500 으로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const operation = res.body.paths['/api/v1/users/me']?.delete;
    expect(operation).toBeDefined();
    expect(operation.security).toEqual([{ bearer: [] }]);
    expect(operation.tags).toEqual(['Users']);
    expect(Object.keys(operation.responses).sort()).toEqual([
      '204',
      '401',
      '500',
    ]);
  });
});
