import type { OAuthProfile } from './oauth-provider.client.js';
import {
  OAuthHttpClient,
  pickNickname,
  type OAuthClientOptions,
} from './oauth-http.client.js';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USER_INFO_URL =
  'https://openidconnect.googleapis.com/v1/userinfo';

export class GoogleOAuthClient extends OAuthHttpClient {
  constructor(options: OAuthClientOptions) {
    super(GoogleOAuthClient.name, options);
  }

  async getProfile(code: string): Promise<OAuthProfile> {
    const accessToken = await this.exchangeCode(GOOGLE_TOKEN_URL, code);
    const userInfo = await this.fetchUserInfo(
      GOOGLE_USER_INFO_URL,
      accessToken,
    );

    const { sub } = userInfo;
    if (typeof sub !== 'string' || sub.trim() === '') {
      throw this.fail('사용자 정보에 sub 가 없음');
    }
    return { providerId: sub, nickname: pickNickname(userInfo.name) };
  }
}
