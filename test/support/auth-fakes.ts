import {
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  OAuthProfile,
  OAuthProviderClient,
} from '../../src/auth/oauth/oauth-provider.client.js';
import type {
  AuthProvider,
  CreateUserInput,
  User,
} from '../../src/users/user.model.js';

/** 실제 Supabase 대신 쓰는 메모리 저장소 (인증 흐름에 필요한 메서드만) */
export class InMemoryUsersRepository {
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
    // DB identity 처럼 지워진 id 를 다시 쓰지 않는다.
    this.nextId += 1;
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

  delete(id: number): Promise<void> {
    this.users.delete(id);
    return Promise.resolve();
  }
}

/** 인가 코드 → 프로필 표로 답하는 가짜 제공자. 실제 카카오·구글에 접속하지 않는다. */
export class FakeOAuthClient implements OAuthProviderClient {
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
