import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import { generateVAPIDKeys } from 'web-push';

// 웹 푸시 VAPID 키는 테스트를 실행할 때마다 새로 만든다(개인키를 저장소 파일에 두지 않는다).
// 테스트는 실제 푸시 서비스에 보내지 않는다.
const vapid = generateVAPIDKeys();

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // 테스트는 실제 Supabase 에 접속하지 않는다. createClient 는 생성 시 접속하지 않으므로 더미 값으로 충분하다.
    env: {
      SUPABASE_URL: 'http://localhost:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      JWT_ACCESS_SECRET: 'test-jwt-access-secret-0123456789ab',
      JWT_ACCESS_EXPIRES_IN: '1h',
      REFRESH_TOKEN_TTL_DAYS: '14',
      // OAuth 제공자에는 접속하지 않는다(테스트는 가짜 fetch·가짜 클라이언트를 쓴다).
      KAKAO_CLIENT_ID: 'test-kakao-client-id',
      KAKAO_CLIENT_SECRET: 'test-kakao-client-secret',
      GOOGLE_CLIENT_ID: 'test-google-client-id',
      GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
      OAUTH_REDIRECT_URI: 'http://localhost:5173/login/callback',
      // 손님 API 요청 수 제한. 다른 e2e 가 한 파일에서 60회 넘게 불러도 걸리지 않게 크게 둔다.
      // 제한 동작은 test/customer-rate-limit.e2e-spec.ts 가 낮은 값으로 따로 확인한다.
      CUSTOMER_RATE_LIMIT_PER_MINUTE: '100000',
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:test@example.com',
      // CORS 허용 출처. setupApp 에 corsOrigins 를 넘기는 것은 test/cors.e2e-spec.ts 뿐이다.
      CORS_ORIGINS: 'http://localhost:5173',
      // 주변 구독 보관 일수. 로컬 .env 값과 관계없이 기본값(90)으로 고정한다.
      NEARBY_SUBSCRIPTION_RETENTION_DAYS: '90',
    },
  },
});
