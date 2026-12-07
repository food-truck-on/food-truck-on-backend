import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthProvider, User } from '../users/user.model.js';
import {
  UserAlreadyExistsError,
  UsersRepository,
} from '../users/users.repository.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
  type OAuthProfile,
} from './oauth/oauth-provider.client.js';
import { TokenService } from './token.service.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface SocialLoginResult extends TokenPair {
  user: Pick<User, 'id' | 'nickname'>;
  isNewUser: boolean;
}

export const INVALID_REFRESH_TOKEN_MESSAGE =
  'refresh token 이 유효하지 않거나 만료되었습니다.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly tokens: TokenService,
    private readonly users: UsersRepository,
    @Inject(OAUTH_CLIENTS) private readonly oauthClients: OAuthClients,
  ) {}

  /**
   * 인가 코드로 제공자 사용자 정보를 가져와 로그인한다. 처음이면 가입시킨다.
   * 닉네임은 가입할 때만 저장하고, 기존 사용자의 닉네임은 바꾸지 않는다.
   * 새 refresh token 을 저장하므로 이전에 발급된 refresh token(다른 기기)은 무효가 된다.
   */
  async socialLogin(
    provider: AuthProvider,
    code: string,
  ): Promise<SocialLoginResult> {
    const profile = await this.oauthClients[provider].getProfile(code);
    const { user, isNewUser } = await this.findOrCreateUser(provider, profile);

    const refresh = this.tokens.generateRefreshToken();
    await this.users.setRefreshToken(user.id, refresh.hash, refresh.expiresAt);
    return {
      accessToken: await this.tokens.signAccessToken(user.id),
      refreshToken: refresh.token,
      user: { id: user.id, nickname: user.nickname },
      isNewUser,
    };
  }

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

  private async findOrCreateUser(
    provider: AuthProvider,
    profile: OAuthProfile,
  ): Promise<{ user: User; isNewUser: boolean }> {
    const existing = await this.users.findByProvider(
      provider,
      profile.providerId,
    );
    if (existing !== null) {
      return { user: existing, isNewUser: false };
    }
    try {
      const created = await this.users.create({
        provider,
        providerId: profile.providerId,
        nickname: profile.nickname,
      });
      return { user: created, isNewUser: true };
    } catch (error) {
      if (!(error instanceof UserAlreadyExistsError)) {
        throw error;
      }
      // 같은 계정으로 동시에 로그인해 다른 요청이 먼저 가입시킨 경우. 그 사용자로 로그인한다.
      const raced = await this.users.findByProvider(
        provider,
        profile.providerId,
      );
      if (raced === null) {
        this.logger.error(
          'users.create 가 중복이라 했지만 다시 조회한 사용자가 없음',
        );
        throw new InternalServerErrorException();
      }
      return { user: raced, isNewUser: false };
    }
  }
}
