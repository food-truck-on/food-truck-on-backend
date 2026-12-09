import { createClient } from '@supabase/supabase-js';
import { runSeedCommand } from './seed/seed-runner.js';

/**
 * 시드 스크립트 진입점(`npm run seed`·`npm run seed:clear` → `node dist/seed.js [clear]`).
 * 로직은 `seed/seed-runner.ts` 에 있고, 이 파일은 실제 클라이언트를 넘겨 실행만 한다.
 * 규칙: docs/SEED.md
 */
process.exitCode = await runSeedCommand({
  argv: process.argv.slice(2),
  env: process.env,
  createClient: (url, serviceRoleKey) =>
    createClient(url, serviceRoleKey, { auth: { persistSession: false } }),
});
