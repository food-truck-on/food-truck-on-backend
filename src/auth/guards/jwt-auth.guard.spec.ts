import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '../../users/user.model.js';
import type { UsersRepository } from '../../users/users.repository.js';
import type { AuthenticatedRequest } from '../authenticated-request.js';
import { TokenService } from '../token.service.js';
import { extractBearerToken, JwtAuthGuard } from './jwt-auth.guard.js';

const SECRET = 'guard-test-secret-0123456789abcdef';

const user: User = {
  id: 1,
  provider: 'kakao',
  providerId: 'kakao-1',
  nickname: '사장님',
  refreshTokenHash: null,
  refreshTokenExpiresAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function contextFor(request: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  let tokens: TokenService;
  let findById: ReturnType<typeof vi.fn>;
  let guard: JwtAuthGuard;

  beforeEach(() => {
    tokens = new TokenService(
      new JwtService({ secret: SECRET }),
      new ConfigService({
        JWT_ACCESS_EXPIRES_IN: '1h',
        REFRESH_TOKEN_TTL_DAYS: 14,
      }) as never,
    );
    findById = vi.fn(async (id: number) => (id === user.id ? user : null));
    guard = new JwtAuthGuard(tokens, {
      findById,
    } as unknown as UsersRepository);
  });

  it('유효한 토큰이면 통과하고 요청에 사용자를 붙인다', async () => {
    const token = await tokens.signAccessToken(user.id);
    const request: Partial<AuthenticatedRequest> = {
      headers: { authorization: `Bearer ${token}` },
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.user).toBe(user);
    expect(findById).toHaveBeenCalledWith(user.id);
  });

  it.each(['bearer', 'BEARER', 'BeArEr'])(
    '스킴 이름은 대소문자를 구분하지 않는다 (%s)',
    async (scheme) => {
      const token = await tokens.signAccessToken(user.id);
      const request: Partial<AuthenticatedRequest> = {
        headers: { authorization: `${scheme} ${token}` },
      };

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
      expect(request.user).toBe(user);
    },
  );

  it('Authorization 헤더가 없으면 401', async () => {
    await expect(
      guard.canActivate(contextFor({ headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each(['Basic abc', 'Bearer', 'Bearer ', 'Bearer a b', 'Bearertoken'])(
    'Bearer 형식이 아니면 401 (%s)',
    async (authorization) => {
      await expect(
        guard.canActivate(contextFor({ headers: { authorization } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(findById).not.toHaveBeenCalled();
    },
  );

  it('만료된 토큰이면 401', async () => {
    const expired = await new JwtService({ secret: SECRET }).signAsync({
      sub: '1',
      exp: Math.floor(Date.now() / 1000) - 10,
    });

    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: `Bearer ${expired}` } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('서명이 다르면 401', async () => {
    const forged = await new JwtService({
      secret: 'wrong-secret-0123456789abcdefghij',
    }).signAsync({
      sub: '1',
    });

    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: `Bearer ${forged}` } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('토큰은 유효하지만 사용자가 없으면(탈퇴 등) 401', async () => {
    const token = await tokens.signAccessToken(999);

    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: `Bearer ${token}` } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('extractBearerToken', () => {
  it('Bearer 토큰을 꺼낸다', () => {
    expect(extractBearerToken('Bearer abc.def')).toBe('abc.def');
  });

  it('스킴 이름은 대소문자를 구분하지 않는다', () => {
    expect(extractBearerToken('bearer abc.def')).toBe('abc.def');
  });

  it.each([undefined, '', 'abc', 'Token abc'])('%s 면 null', (header) => {
    expect(extractBearerToken(header)).toBeNull();
  });
});
