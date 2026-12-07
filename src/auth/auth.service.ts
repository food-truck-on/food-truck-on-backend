import { Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersRepository } from '../users/users.repository.js';
import { TokenService } from './token.service.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export const INVALID_REFRESH_TOKEN_MESSAGE =
  'refresh token 이 유효하지 않거나 만료되었습니다.';

@Injectable()
export class AuthService {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UsersRepository,
  ) {}

  /** refresh token rotation. 없음·만료·이미 교체됨(재사용)·로그아웃 후면 401. */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const oldHash = this.tokens.hashRefreshToken(refreshToken);
    const next = this.tokens.generateRefreshToken();
    const user = await this.users.rotateRefreshToken(
      oldHash,
      next.hash,
      next.expiresAt,
    );
    if (user === null) {
      throw new UnauthorizedException(INVALID_REFRESH_TOKEN_MESSAGE);
    }
    return {
      accessToken: await this.tokens.signAccessToken(user.id),
      refreshToken: next.token,
    };
  }

  /** refresh token 을 지워 무효화한다. 이미 로그아웃 상태여도 성공한다. */
  async logout(userId: number): Promise<void> {
    await this.users.clearRefreshToken(userId);
  }
}
