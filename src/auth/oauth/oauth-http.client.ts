import {
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  OAuthProfile,
  OAuthProviderClient,
} from './oauth-provider.client.js';

export type FetchFn = typeof fetch;

export interface OAuthClientOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** 테스트에서 가짜로 바꿔 끼운다. 기본은 Node 내장 fetch. */
  fetch?: FetchFn;
  /** 요청 하나의 제한 시간(ms). 기본 5초 */
  timeoutMs?: number;
}

export const INVALID_AUTHORIZATION_CODE_MESSAGE =
  '인가 코드가 유효하지 않거나 이미 사용되었습니다.';
/** 제공자가 닉네임을 주지 않았을 때 쓰는 값 */
export const DEFAULT_NICKNAME = '사장님';
export const DEFAULT_OAUTH_TIMEOUT_MS = 5000;

/**
 * 토큰 교환이 4xx 여도 인가 코드 문제가 아니라 서버 설정(client_id·secret·redirect_uri) 문제인 오류.
 * 사용자가 고칠 수 없으므로 401 이 아니라 500 으로 답한다.
 */
const SERVER_CONFIG_ERRORS = new Set([
  'invalid_client',
  'unauthorized_client',
  'unsupported_grant_type',
  'redirect_uri_mismatch',
]);

/** 로그에 남겨도 되는 제공자 세부 오류 코드(예: 카카오 KOE303) 모양. 자유 문장은 남기지 않는다. */
const SAFE_ERROR_CODE = /^[A-Za-z0-9_-]{1,64}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 중첩 객체에서 경로를 따라 값을 꺼낸다. 중간이 객체가 아니면 undefined. */
export function pick(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

/** 후보 중 처음으로 비어 있지 않은 문자열(앞뒤 공백 제거). 없으면 기본 닉네임. */
export function pickNickname(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return candidate.trim();
    }
  }
  return DEFAULT_NICKNAME;
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown';
}

/**
 * Authorization Code 방식 제공자 공통 HTTP 처리.
 * 인가 코드·토큰·제공자 응답 원문은 클라이언트에 내보내지 않고, 진단에 필요한 상태·오류 코드만 로그로 남긴다.
 */
export abstract class OAuthHttpClient implements OAuthProviderClient {
  protected readonly logger: Logger;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  constructor(
    name: string,
    protected readonly options: OAuthClientOptions,
  ) {
    this.logger = new Logger(name);
    this.fetchFn =
      options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS;
  }

  abstract getProfile(code: string): Promise<OAuthProfile>;

  /** 인가 코드를 제공자 access token 으로 바꾼다. */
  protected async exchangeCode(
    tokenUrl: string,
    code: string,
  ): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.options.clientId,
      client_secret: this.options.clientSecret,
      redirect_uri: this.options.redirectUri,
      code,
    });
    const response = await this.send('토큰 교환', tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        Accept: 'application/json',
      },
      body,
    });
    const payload = await this.readJson(response);

    if (!response.ok) {
      const errorCode = pick(payload, 'error');
      // error_description 은 원문 문장이라 남기지 않고, 짧은 코드 모양의 error_code 만 덧붙인다.
      const providerCode = pick(payload, 'error_code');
      const detail =
        `status=${response.status} error=${typeof errorCode === 'string' ? errorCode : '-'}` +
        (typeof providerCode === 'string' && SAFE_ERROR_CODE.test(providerCode)
          ? ` error_code=${providerCode}`
          : '');
      if (
        response.status >= 400 &&
        response.status < 500 &&
        !(typeof errorCode === 'string' && SERVER_CONFIG_ERRORS.has(errorCode))
      ) {
        this.logger.warn(`토큰 교환 거절(인가 코드 무효): ${detail}`);
        throw new UnauthorizedException(INVALID_AUTHORIZATION_CODE_MESSAGE);
      }
      throw this.fail(`토큰 교환 실패: ${detail}`);
    }

    const accessToken = pick(payload, 'access_token');
    if (typeof accessToken !== 'string' || accessToken === '') {
      throw this.fail('토큰 교환 응답에 access_token 이 없음');
    }
    return accessToken;
  }

  /**
   * 제공자 access token 으로 사용자 정보를 가져온다.
   * 방금 받은 토큰이 거절되는 것(401 포함)은 사용자가 고칠 수 없는 제공자·서버 문제이므로 모두 500 이다.
   */
  protected async fetchUserInfo(
    userInfoUrl: string,
    accessToken: string,
  ): Promise<Record<string, unknown>> {
    const response = await this.send('사용자 정보 조회', userInfoUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      // 읽지 않을 본문은 취소해 연결 자원을 바로 돌려준다.
      await this.discardBody(response);
      throw this.fail(`사용자 정보 조회 실패: status=${response.status}`);
    }
    const payload = await this.readJson(response);
    if (!isRecord(payload)) {
      throw this.fail('사용자 정보 응답 형식 오류');
    }
    return payload;
  }

  /** 로그를 남기고 원문 없는 500 예외를 돌려준다. */
  protected fail(reason: string): InternalServerErrorException {
    this.logger.error(reason);
    return new InternalServerErrorException();
  }

  private async send(
    step: string,
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await this.fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // 네트워크 오류·타임아웃(TimeoutError)
      throw this.fail(`${step} 요청 실패: ${describeError(error)}`);
    }
  }

  /** 읽지 않을 본문을 버린다. 취소가 실패해도 원래 오류 흐름을 바꾸지 않는다. */
  private async discardBody(response: Response): Promise<void> {
    try {
      await response.body?.cancel();
    } catch {
      // 무시
    }
  }

  /** JSON 이 아니거나 본문을 읽다 실패하면 undefined. (실패해도 본문은 소비된다) */
  private async readJson(response: Response): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch {
      return undefined;
    }
  }
}
