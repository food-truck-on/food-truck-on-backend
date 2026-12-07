import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { TokenService } from '../src/auth/token.service.js';
import type { User } from '../src/users/user.model.js';
import { UsersRepository } from '../src/users/users.repository.js';

/** 실제 Supabase 대신 쓰는 메모리 저장소 (인증 흐름에 필요한 메서드만) */
class InMemoryUsersRepository {
  readonly users = new Map<number, User>();

  findById(id: number): Promise<User | null> {
    return Promise.resolve(this.users.get(id) ?? null);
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

const unauthorizedBody = {
  error: { code: 'UNAUTHORIZED', message: expect.any(String) },
};

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let tokens: TokenService;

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

  it('Swagger 문서에 refresh·logout 경로가 있고 logout 은 Bearer 인증을 쓴다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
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
