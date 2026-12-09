import {
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Mock } from 'vitest';
import type { CreateUserInput, User } from '../users/user.model.js';
import {
  UserAlreadyExistsError,
  type UsersRepository,
} from '../users/users.repository.js';
import { AuthService } from './auth.service.js';
import type {
  OAuthClients,
  OAuthProfile,
} from './oauth/oauth-provider.client.js';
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
    service = new AuthService(
      tokens,
      users as unknown as UsersRepository,
      {} as OAuthClients,
    );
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

function createTokens(): TokenService {
  return new TokenService(
    new JwtService({ secret: 'auth-service-secret-0123456789abcd' }),
    new ConfigService({
      JWT_ACCESS_EXPIRES_IN: '1h',
      REFRESH_TOKEN_TTL_DAYS: 14,
    }) as never,
  );
}

function makeUser(id: number, input: CreateUserInput): User {
  return {
    id,
    ...input,
    refreshTokenHash: null,
    refreshTokenExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('AuthService.socialLogin', () => {
  let tokens: TokenService;
  let stored: User[];
  let repo: {
    findByProvider: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    setRefreshToken: ReturnType<typeof vi.fn>;
  };
  let profile: OAuthProfile;
  let getProfile: Mock<(code: string) => Promise<OAuthProfile>>;
  let service: AuthService;

  beforeEach(() => {
    tokens = createTokens();
    stored = [];
    repo = {
      findByProvider: vi.fn((provider: string, providerId: string) =>
        Promise.resolve(
          stored.find(
            (u) => u.provider === provider && u.providerId === providerId,
          ) ?? null,
        ),
      ),
      create: vi.fn((input: CreateUserInput) => {
        const user = makeUser(stored.length + 1, input);
        stored.push(user);
        return Promise.resolve(user);
      }),
      setRefreshToken: vi.fn(() => Promise.resolve()),
    };
    profile = { providerId: 'kakao-777', nickname: '붕어빵 사장' };
    getProfile = vi.fn((_code: string) => Promise.resolve(profile));
    const unused = {
      getProfile: () => Promise.reject(new Error('호출되면 안 됨')),
    };
    service = new AuthService(tokens, repo as unknown as UsersRepository, {
      kakao: { getProfile },
      google: unused,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('처음 로그인하면 가입시키고 is_new_user true 와 토큰을 돌려준다', async () => {
    const result = await service.socialLogin('kakao', 'auth-code');

    expect(getProfile).toHaveBeenCalledWith('auth-code');
    expect(repo.create).toHaveBeenCalledWith({
      provider: 'kakao',
      providerId: 'kakao-777',
      nickname: '붕어빵 사장',
    });
    expect(result.isNewUser).toBe(true);
    expect(result.user).toEqual({ id: 1, nickname: '붕어빵 사장' });
    await expect(tokens.verifyAccessToken(result.accessToken)).resolves.toBe(1);
  });

  it('발급한 refresh token 의 해시와 만료를 저장한다', async () => {
    const before = Date.now();
    const result = await service.socialLogin('kakao', 'auth-code');

    expect(repo.setRefreshToken).toHaveBeenCalledTimes(1);
    const [id, hash, expiresAt] = repo.setRefreshToken.mock.calls[0] as [
      number,
      string,
      Date,
    ];
    expect(id).toBe(1);
    expect(hash).toBe(tokens.hashRefreshToken(result.refreshToken));
    expect(expiresAt.getTime()).toBeGreaterThan(before);
  });

  it('이미 가입한 사용자면 만들지 않고 is_new_user false, 닉네임도 바꾸지 않는다', async () => {
    stored.push(
      makeUser(9, {
        provider: 'kakao',
        providerId: 'kakao-777',
        nickname: '원래 닉네임',
      }),
    );

    const result = await service.socialLogin('kakao', 'auth-code');

    expect(repo.create).not.toHaveBeenCalled();
    expect(result.isNewUser).toBe(false);
    expect(result.user).toEqual({ id: 9, nickname: '원래 닉네임' });
    expect(repo.setRefreshToken.mock.calls[0]?.[0]).toBe(9);
  });

  it('로그인할 때마다 새 refresh token 을 저장한다(이전 기기 토큰 덮어씀)', async () => {
    const first = await service.socialLogin('kakao', 'code-1');
    const second = await service.socialLogin('kakao', 'code-2');

    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(repo.setRefreshToken).toHaveBeenLastCalledWith(
      1,
      tokens.hashRefreshToken(second.refreshToken),
      expect.any(Date),
    );
  });

  it('같은 provider_id 라도 provider 가 다르면 다른 사용자다', async () => {
    stored.push(
      makeUser(3, {
        provider: 'google',
        providerId: 'kakao-777',
        nickname: '구글 사용자',
      }),
    );

    const result = await service.socialLogin('kakao', 'auth-code');

    expect(repo.findByProvider).toHaveBeenCalledWith('kakao', 'kakao-777');
    expect(result.isNewUser).toBe(true);
  });

  it('동시 가입 경쟁으로 create 가 중복(23505)이면 다시 조회한 기존 사용자로 로그인한다', async () => {
    const winner = makeUser(4, {
      provider: 'kakao',
      providerId: 'kakao-777',
      nickname: '먼저 가입',
    });
    repo.findByProvider
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner);
    repo.create.mockRejectedValueOnce(new UserAlreadyExistsError());

    const result = await service.socialLogin('kakao', 'auth-code');

    expect(repo.findByProvider).toHaveBeenCalledTimes(2);
    expect(result.isNewUser).toBe(false);
    expect(result.user).toEqual({ id: 4, nickname: '먼저 가입' });
    expect(repo.setRefreshToken.mock.calls[0]?.[0]).toBe(4);
  });

  it('중복이라 했는데 다시 조회해도 없으면 500', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    repo.findByProvider.mockResolvedValue(null);
    repo.create.mockRejectedValueOnce(new UserAlreadyExistsError());

    await expect(
      service.socialLogin('kakao', 'auth-code'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(repo.setRefreshToken).not.toHaveBeenCalled();
  });

  it('create 의 다른 오류는 그대로 전달한다', async () => {
    const failure = new InternalServerErrorException();
    repo.create.mockRejectedValueOnce(failure);

    await expect(service.socialLogin('kakao', 'auth-code')).rejects.toBe(
      failure,
    );
  });

  it('인가 코드가 무효(401)면 사용자를 조회·생성하지 않는다', async () => {
    getProfile.mockRejectedValueOnce(new UnauthorizedException());

    await expect(
      service.socialLogin('kakao', 'bad-code'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.findByProvider).not.toHaveBeenCalled();
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.setRefreshToken).not.toHaveBeenCalled();
  });
});
