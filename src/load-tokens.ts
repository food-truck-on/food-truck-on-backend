import { createClient } from '@supabase/supabase-js';
import { runLoadTokensCommand, writeTokensFile } from './load/load-tokens.js';

/**
 * 부하테스트용 사장님 토큰 발급 진입점(`npm run load:tokens` → `node dist/load-tokens.js`).
 * 로직은 `load/load-tokens.ts` 에 있고, 이 파일은 실제 클라이언트·파일 쓰기를 넘겨 실행만 한다.
 * 규칙: docs/LOAD_TEST.md
 */
process.exitCode = await runLoadTokensCommand({
  env: process.env,
  createClient: (url, serviceRoleKey) =>
    createClient(url, serviceRoleKey, { auth: { persistSession: false } }),
  writeFile: writeTokensFile,
});
