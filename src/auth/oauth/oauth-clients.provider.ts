import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { GoogleOAuthClient } from './google-oauth.client.js';
import { KakaoOAuthClient } from './kakao-oauth.client.js';
import type { FetchFn } from './oauth-http.client.js';
import { OAUTH_CLIENTS, type OAuthClients } from './oauth-provider.client.js';

export function createOAuthClients(
  config: ConfigService<EnvironmentVariables, true>,
  fetchFn?: FetchFn,
): OAuthClients {
  const redirectUri = config.get('OAUTH_REDIRECT_URI', { infer: true });
  return {
    kakao: new KakaoOAuthClient({
      clientId: config.get('KAKAO_CLIENT_ID', { infer: true }),
      clientSecret: config.get('KAKAO_CLIENT_SECRET', { infer: true }),
      redirectUri,
      fetch: fetchFn,
    }),
    google: new GoogleOAuthClient({
      clientId: config.get('GOOGLE_CLIENT_ID', { infer: true }),
      clientSecret: config.get('GOOGLE_CLIENT_SECRET', { infer: true }),
      redirectUri,
      fetch: fetchFn,
    }),
  };
}

export const oauthClientsProvider: Provider = {
  provide: OAUTH_CLIENTS,
  inject: [ConfigService],
  useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
    createOAuthClients(config),
};
