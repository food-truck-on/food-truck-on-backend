import { createHash, randomBytes } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import type { EnvironmentVariables } from '../config/env.validation.js';

const REFRESH_TOKEN_BYTES = 32;
const DAY_MS = 24 * 60 * 60 * 1000;
export const INVALID_ACCESS_TOKEN_MESSAGE =
  'access token 이 유효하지 않거나 만료되었습니다.';

export interface IssuedRefreshToken {
  /** 클라이언트에 내려주는 원문. DB 에는 저장하지 않는다. */
  token: string;
  /** DB 에 저장하는 SHA-256 hex 해시 */
  hash: string;
  expiresAt: Date;
}

/** access token(JWT HS256)과 refresh token(무작위 문자열) 발급·검증 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** `sub` 에는 사용자 id 를 문자열로 넣는다(JWT 규격상 문자열). */
  signAccessToken(userId: number): Promise<string> {
    const expiresIn = this.config.get('JWT_ACCESS_EXPIRES_IN', {
      infer: true,
    }) as JwtSignOptions['expiresIn'];
    return this.jwt.signAsync(
      { sub: String(userId) },
      { algorithm: 'HS256', expiresIn },
    );
  }

  /** 검증에 성공하면 사용자 id. 만료·서명 오류·형식 오류는 모두 UnauthorizedException. */
  async verifyAccessToken(token: string): Promise<number> {
    let payload: { sub?: unknown };
    try {
      payload = await this.jwt.verifyAsync<{ sub?: unknown }>(token, {
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException(INVALID_ACCESS_TOKEN_MESSAGE);
    }
    const userId =
      typeof payload.sub === 'string' && /^[1-9]\d*$/.test(payload.sub)
        ? Number(payload.sub)
        : NaN;
    if (!Number.isSafeInteger(userId)) {
      throw new UnauthorizedException(INVALID_ACCESS_TOKEN_MESSAGE);
    }
    return userId;
  }

  generateRefreshToken(now: Date = new Date()): IssuedRefreshToken {
    const token = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    const ttlDays = this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    return {
      token,
      hash: this.hashRefreshToken(token),
      expiresAt: new Date(now.getTime() + ttlDays * DAY_MS),
    };
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
