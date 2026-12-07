import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '../users/user.model.js';
import type { UsersRepository } from '../users/users.repository.js';
import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';

/** rotateRefreshToken·clearRefreshToken 만 흉내 내는 메모리 저장소 */
class InMemoryUsers {
  constructor(public user: User) {}

  rotateRefreshToken(oldHash: string, newHash: string, newExpiresAt: Date) {
    const { refreshTokenHash, refreshTokenExpiresAt } = this.user;
    if (
      refreshTokenHash !== oldHash ||
      refreshTokenExpiresAt === null ||
      refreshTokenExpiresAt.getTime() <= Date.now()
    ) {
      return Promise.resolve(null);
    }
    this.user = {
      ...this.user,
      refreshTokenHash: newHash,
      refreshTokenExpiresAt: newExpiresAt,
    };
    return Promise.resolve(this.user);
  }

  clearRefreshToken(id: number) {
    if (id === this.user.id) {
      this.user = {
        ...this.user,
        refreshTokenHash: null,
        refreshTokenExpiresAt: null,
      };
    }
    return Promise.resolve();
  }
}

describe('AuthService', () => {
  let tokens: TokenService;
  let users: InMemoryUsers;
  let service: AuthService;
  let refreshToken: string;

  beforeEach(() => {
    tokens = new TokenService(
      new JwtService({ secret: 'auth-service-secret-0123456789abcd' }),
      new ConfigService({
        JWT_ACCESS_EXPIRES_IN: '1h',
        REFRESH_TOKEN_TTL_DAYS: 14,
      }) as never,
    );
    const issued = tokens.generateRefreshToken();
    refreshToken = issued.token;
    users = new InMemoryUsers({
      id: 5,
      provider: 'google',
      providerId: 'g-5',
      nickname: '사장님',
      refreshTokenHash: issued.hash,
      refreshTokenExpiresAt: issued.expiresAt,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    service = new AuthService(tokens, users as unknown as UsersRepository);
  });

  it('refresh 는 새 access·refresh token 을 발급하고 저장된 해시를 교체한다', async () => {
    const pair = await service.refresh(refreshToken);

    await expect(tokens.verifyAccessToken(pair.accessToken)).resolves.toBe(5);
    expect(pair.refreshToken).not.toBe(refreshToken);
    expect(users.user.refreshTokenHash).toBe(
      tokens.hashRefreshToken(pair.refreshToken),
    );
  });

  it('이미 교체된 refresh token 을 다시 쓰면 401', async () => {
    await service.refresh(refreshToken);

    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('새로 받은 refresh token 으로는 다시 재발급된다', async () => {
    const first = await service.refresh(refreshToken);

    await expect(service.refresh(first.refreshToken)).resolves.toEqual({
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
  });

  it('만료된 refresh token 은 401', async () => {
    users.user = {
      ...users.user,
      refreshTokenExpiresAt: new Date(Date.now() - 1000),
    };

    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('모르는 refresh token 은 401', async () => {
    await expect(service.refresh('unknown-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logout 후에는 refresh 가 401', async () => {
    await service.logout(5);

    expect(users.user.refreshTokenHash).toBeNull();
    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
