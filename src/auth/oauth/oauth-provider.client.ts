import type { AuthProvider } from '../../users/user.model.js';

/** 제공자에서 받아 온 사용자 정보 */
export interface OAuthProfile {
  /** 제공자 안에서 사용자를 구분하는 값 (카카오 회원번호, 구글 sub) */
  providerId: string;
  nickname: string;
}

/**
 * OAuth 인가 코드(`code`)를 제공자 토큰으로 바꾸고 사용자 정보를 가져온다.
 * 코드가 무효·이미 사용됨이면 UnauthorizedException, 제공자 장애·네트워크 오류·응답 형식 이상이면
 * InternalServerErrorException 을 던진다. 어느 쪽이든 제공자 응답 원문은 응답에 넣지 않는다.
 */
export interface OAuthProviderClient {
  getProfile(code: string): Promise<OAuthProfile>;
}

/** provider 별 클라이언트 맵의 DI 토큰 */
export const OAUTH_CLIENTS = Symbol('OAUTH_CLIENTS');

export type OAuthClients = Record<AuthProvider, OAuthProviderClient>;
