import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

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
    },
  },
});
