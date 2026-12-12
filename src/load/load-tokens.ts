import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SEED_PROVIDER_ID_LIKE } from '../seed/seed-data.js';
import {
  assertNotProduction,
  assertTargetHost,
  parseSupabaseUrl,
  SeedConfigError,
} from '../seed/seed-runner.js';

/**
 * 부하테스트(k6 `load/owner.js`)용 사장님 access token 발급 로직. 규칙: docs/LOAD_TEST.md
 * - 시드 사용자(`users.provider_id` 가 `seed:` 로 시작)만 대상으로 한다. 실제 사용자 토큰은 만들지 않는다.
 * - 안전장치는 시드와 같다: `NODE_ENV=production` 거부, `SEED_TARGET_HOST` 가 `SUPABASE_URL` 호스트와 같아야 한다.
 * - 토큰은 서버의 `TokenService.signAccessToken` 과 같은 모양(HS256, `sub` = 사용자 id 문자열)이다.
 * - 토큰·비밀키 값은 로그·오류 메시지에 넣지 않는다. 파일(`load/.tokens.json`, git 제외)에만 쓴다.
 */

/** 환경 변수 오류. 메시지에 비밀 값을 넣지 않는다. */
export class LoadTokensConfigError extends Error {}
/** DB 오류 또는 시드 데이터가 없음 */
export class LoadTokensRunError extends Error {}

/** 서버 env 검증(`env.validation.ts`)과 같은 최소 길이 */
export const JWT_ACCESS_SECRET_MIN_LENGTH = 32;
export const DEFAULT_LOAD_TOKEN_EXPIRES_IN = '2h';
export const DEFAULT_LOAD_TOKENS_FILE = 'load/.tokens.json';
/** 서버 `JWT_ACCESS_EXPIRES_IN` 과 같은 형식(숫자 + s·m·h·d). 단위가 없으면 jsonwebtoken 이 밀리초로 읽는다. */
const EXPIRES_IN_PATTERN = /^[1-9]\d*[smhd]$/;

export interface LoadTokensEnv {
  supabaseUrl: string;
  /** `SUPABASE_URL` 의 호스트. `SEED_TARGET_HOST` 와 같음을 확인했다. */
  targetHost: string;
  serviceRoleKey: string;
  jwtSecret: string;
  expiresIn: string;
  outFile: string;
}

/** `.tokens.json` 한 줄. k6 `load/owner.js` 가 읽는다. */
export interface LoadTokenEntry {
  userId: number;
  foodTruckId: number;
  token: string;
}

function isBlank(value: string | undefined): value is undefined {
  return value === undefined || value.trim() === '';
}

function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (isBlank(value)) {
    throw new LoadTokensConfigError(`환경 변수 ${key} 가 설정되지 않았습니다.`);
  }
  return value.trim();
}

/**
 * 토큰 발급에 필요한 환경 변수만 검증한다.
 * 필수: `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SEED_TARGET_HOST`(일치)·`JWT_ACCESS_SECRET`(32자 이상).
 * 선택: `LOAD_TOKEN_EXPIRES_IN`(기본 2h)·`LOAD_TOKENS_FILE`(기본 load/.tokens.json).
 */
export function parseLoadTokensEnv(env: NodeJS.ProcessEnv): LoadTokensEnv {
  const supabase = parseSupabaseUrl(env);
  const serviceRoleKey = requireEnv(env, 'SUPABASE_SERVICE_ROLE_KEY');
  assertTargetHost(env, supabase.host);

  // 비밀키는 앞뒤 공백까지 서버와 같은 값이어야 서명이 맞으므로 trim 하지 않는다(서버 검증과 같다).
  const jwtSecret = env.JWT_ACCESS_SECRET;
  if (isBlank(jwtSecret)) {
    throw new LoadTokensConfigError(
      '환경 변수 JWT_ACCESS_SECRET 가 설정되지 않았습니다. 부하테스트 대상 서버와 같은 값을 넣으세요.',
    );
  }
  if (jwtSecret.length < JWT_ACCESS_SECRET_MIN_LENGTH) {
    throw new LoadTokensConfigError(
      `환경 변수 JWT_ACCESS_SECRET 은 ${JWT_ACCESS_SECRET_MIN_LENGTH}자 이상이어야 합니다.`,
    );
  }

  const rawExpiresIn = env.LOAD_TOKEN_EXPIRES_IN;
  const expiresIn = isBlank(rawExpiresIn)
    ? DEFAULT_LOAD_TOKEN_EXPIRES_IN
    : rawExpiresIn.trim();
  if (!EXPIRES_IN_PATTERN.test(expiresIn)) {
    throw new LoadTokensConfigError(
      '환경 변수 LOAD_TOKEN_EXPIRES_IN 은 양의 정수 + 단위(s·m·h·d) 형식이어야 합니다. 예: 2h',
    );
  }

  const rawOutFile = env.LOAD_TOKENS_FILE;
  const outFile = isBlank(rawOutFile)
    ? DEFAULT_LOAD_TOKENS_FILE
    : rawOutFile.trim();

  return {
    supabaseUrl: supabase.url,
    targetHost: supabase.host,
    serviceRoleKey,
    jwtSecret,
    expiresIn,
    outFile,
  };
}

interface DbError {
  message: string;
  code?: string;
}

function check(step: string, error: DbError | null): void {
  if (error) {
    const code = error.code ? ` (${error.code})` : '';
    throw new LoadTokensRunError(`${step} 실패${code}: ${error.message}`);
  }
}

/**
 * 시드 사용자와 그 사용자 소유 트럭을 짝지어 돌려준다(사용자 id 오름차순).
 * 트럭이 없는 시드 사용자는 뺀다. 트럭이 여럿이면 id 가 가장 작은 트럭을 쓴다.
 */
export async function findSeedOwners(
  client: SupabaseClient,
): Promise<{ userId: number; foodTruckId: number }[]> {
  const users = await client
    .from('users')
    .select('id')
    .like('provider_id', SEED_PROVIDER_ID_LIKE);
  check('users 조회', users.error);
  const userIds = ((users.data ?? []) as { id: number }[]).map((row) => row.id);
  if (userIds.length === 0) {
    throw new LoadTokensRunError(
      '시드 사용자가 없습니다. 먼저 npm run seed 로 시드를 넣으세요.',
    );
  }

  const trucks = await client
    .from('food_trucks')
    .select('id, owner_id')
    .in('owner_id', userIds);
  check('food_trucks 조회', trucks.error);
  const truckByOwner = new Map<number, number>();
  for (const row of (trucks.data ?? []) as { id: number; owner_id: number }[]) {
    const current = truckByOwner.get(row.owner_id);
    if (current === undefined || row.id < current) {
      truckByOwner.set(row.owner_id, row.id);
    }
  }

  const owners = [...userIds]
    .sort((a, b) => a - b)
    .flatMap((userId) => {
      const foodTruckId = truckByOwner.get(userId);
      return foodTruckId === undefined ? [] : [{ userId, foodTruckId }];
    });
  if (owners.length === 0) {
    throw new LoadTokensRunError(
      '트럭이 있는 시드 사용자가 없습니다. npm run seed 로 시드를 다시 넣으세요.',
    );
  }
  return owners;
}

/** 서버 `TokenService.signAccessToken` 과 같은 규칙으로 서명한다(HS256, `sub` = 사용자 id 문자열). */
export async function signLoadTokens(
  owners: readonly { userId: number; foodTruckId: number }[],
  jwtSecret: string,
  expiresIn: string,
): Promise<LoadTokenEntry[]> {
  const jwt = new JwtService({ secret: jwtSecret });
  return Promise.all(
    owners.map(async ({ userId, foodTruckId }) => ({
      userId,
      foodTruckId,
      token: await jwt.signAsync(
        { sub: String(userId) },
        {
          algorithm: 'HS256',
          expiresIn: expiresIn as JwtSignOptions['expiresIn'],
        },
      ),
    })),
  );
}

/** 기본 파일 쓰기: 디렉터리가 없으면 만들고, 본인만 읽을 수 있게(0600) 쓴다. */
export async function writeTokensFile(
  path: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, { encoding: 'utf8', mode: 0o600 });
}

export interface LoadTokensCommandDeps {
  env: NodeJS.ProcessEnv;
  /** Supabase 클라이언트를 만든다. 환경 변수 검증을 모두 통과한 뒤에만 부른다. */
  createClient: (url: string, serviceRoleKey: string) => SupabaseClient;
  writeFile: (path: string, content: string) => Promise<void>;
  log?: (message: string) => void;
  error?: (message: string) => void;
}

/**
 * `npm run load:tokens` 진입점의 본체. 성공하면 0, 실패하면 1 을 돌려준다(던지지 않는다).
 * production 거부·환경 변수 검증이 끝나기 전에는 클라이언트를 만들지 않는다(DB 접속 없음).
 */
export async function runLoadTokensCommand(
  deps: LoadTokensCommandDeps,
): Promise<number> {
  const log = deps.log ?? ((message: string) => console.log(message));
  const error = deps.error ?? ((message: string) => console.error(message));
  try {
    assertNotProduction(deps.env);
    const env = parseLoadTokensEnv(deps.env);
    log(`[load:tokens] 대상: ${env.targetHost}`);
    const client = deps.createClient(env.supabaseUrl, env.serviceRoleKey);
    const owners = await findSeedOwners(client);
    const entries = await signLoadTokens(owners, env.jwtSecret, env.expiresIn);
    await deps.writeFile(env.outFile, `${JSON.stringify(entries, null, 2)}\n`);
    log(
      `[load:tokens] 시드 사장님 ${entries.length}명의 access token(만료 ${env.expiresIn})을 ${env.outFile} 에 썼습니다.`,
    );
    return 0;
  } catch (caught) {
    const message =
      caught instanceof SeedConfigError ||
      caught instanceof LoadTokensConfigError ||
      caught instanceof LoadTokensRunError
        ? caught.message
        : `예기치 못한 오류: ${caught instanceof Error ? caught.message : String(caught)}`;
    error(`[load:tokens] ${message}`);
    return 1;
  }
}
