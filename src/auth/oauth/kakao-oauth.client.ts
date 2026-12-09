import type { OAuthProfile } from './oauth-provider.client.js';
import {
  OAuthHttpClient,
  pick,
  pickNickname,
  type OAuthClientOptions,
} from './oauth-http.client.js';

export const KAKAO_TOKEN_URL = 'https://kauth.kakao.com/oauth/token';
export const KAKAO_USER_INFO_URL = 'https://kapi.kakao.com/v2/user/me';

/** 카카오 회원번호. JSON 숫자(정수)로 오지만 문자열 숫자도 받는다. */
function readKakaoId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    return value;
  }
  return null;
}

export class KakaoOAuthClient extends OAuthHttpClient {
  constructor(options: OAuthClientOptions) {
    super(KakaoOAuthClient.name, options);
  }

  async getProfile(code: string): Promise<OAuthProfile> {
    const accessToken = await this.exchangeCode(KAKAO_TOKEN_URL, code);
    const me = await this.fetchUserInfo(KAKAO_USER_INFO_URL, accessToken);

    const providerId = readKakaoId(me.id);
    if (providerId === null) {
      throw this.fail('사용자 정보에 올바른 id 가 없음');
    }
    return {
      providerId,
      nickname: pickNickname(
        pick(me, 'kakao_account', 'profile', 'nickname'),
        pick(me, 'properties', 'nickname'),
      ),
    };
  }
}
