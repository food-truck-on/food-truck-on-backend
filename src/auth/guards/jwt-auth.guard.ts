import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { UsersRepository } from '../../users/users.repository.js';
import type { AuthenticatedRequest } from '../authenticated-request.js';
import {
  INVALID_ACCESS_TOKEN_MESSAGE,
  TokenService,
} from '../token.service.js';

/** 인증 스킴 이름은 대소문자를 구분하지 않는다(RFC 9110 11.1). */
const BEARER_PATTERN = /^Bearer ([^\s]+)$/i;
const MISSING_TOKEN_MESSAGE =
  'Authorization 헤더에 Bearer access token 이 필요합니다.';

export function extractBearerToken(header: unknown): string | null {
  if (typeof header !== 'string') {
    return null;
  }
  const match = BEARER_PATTERN.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * `Authorization: Bearer <access_token>` 을 검증하고 요청에 사용자를 붙인다.
 * 헤더 없음·형식 오류·만료·서명 오류·사용자 없음은 모두 401 UNAUTHORIZED.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UsersRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(request.headers.authorization);
    if (token === null) {
      throw new UnauthorizedException(MISSING_TOKEN_MESSAGE);
    }
    const userId = await this.tokens.verifyAccessToken(token);
    const user = await this.users.findById(userId);
    if (user === null) {
      throw new UnauthorizedException(INVALID_ACCESS_TOKEN_MESSAGE);
    }
    request.user = user;
    return true;
  }
}
