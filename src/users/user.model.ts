export const AUTH_PROVIDERS = ['kakao', 'google'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/** 도메인 사용자(사장님). DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface User {
  id: number;
  provider: AuthProvider;
  providerId: string;
  nickname: string;
  refreshTokenHash: string | null;
  refreshTokenExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateUserInput {
  provider: AuthProvider;
  providerId: string;
  nickname: string;
}
