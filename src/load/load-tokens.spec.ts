import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { TokenService } from '../auth/token.service.js';
import {
  DEFAULT_LOAD_TOKENS_FILE,
  parseLoadTokensEnv,
  runLoadTokensCommand,
  type LoadTokenEntry,
} from './load-tokens.js';

interface Op {
  method: string;
  args: unknown[];
}

interface Query {
  table: string;
  ops: Op[];
}

type Result = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

const CHAIN_METHODS = ['select', 'like', 'in'];

/** supabase-js 쿼리 빌더 흉내. 테이블별 결과를 돌려주고 호출을 기록한다. */
function fakeClient(results: Record<string, Result>) {
  const queries: Query[] = [];
  const client = {
    from(table: string) {
      const query: Query = { table, ops: [] };
      queries.push(query);
      const builder = Promise.resolve(
        results[table] ?? { data: [], error: null },
      ) as Promise<Result> & Record<string, unknown>;
      for (const method of CHAIN_METHODS) {
        builder[method] = (...args: unknown[]) => {
          query.ops.push({ method, args });
          return builder;
        };
      }
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

const SECRET = 'load-test-jwt-access-secret-0123456789';

const BASE_ENV = {
  SUPABASE_URL: 'http://localhost:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'super-secret-service-role-key',
  SEED_TARGET_HOST: 'localhost:54321',
  JWT_ACCESS_SECRET: SECRET,
};

const SEED_RESULTS: Record<string, Result> = {
  users: { data: [{ id: 12 }, { id: 10 }, { id: 11 }], error: null },
  // 11번은 트럭이 없다. 10번은 트럭이 둘이라 작은 id(100)를 쓴다.
  food_trucks: {
    data: [
      { id: 120, owner_id: 12 },
      { id: 101, owner_id: 10 },
      { id: 100, owner_id: 10 },
    ],
    error: null,
  },
};

function run(
  env: NodeJS.ProcessEnv,
  results: Record<string, Result> = SEED_RESULTS,
) {
  const { client, queries } = fakeClient(results);
  const createClient = vi.fn(() => client);
  const writes: { path: string; content: string }[] = [];
  const writeFile = vi.fn((path: string, content: string) => {
    writes.push({ path, content });
    return Promise.resolve();
  });
  const logs: string[] = [];
  const errors: string[] = [];
  const result = runLoadTokensCommand({
    env,
    createClient,
    writeFile,
    log: (message) => logs.push(message),
    error: (message) => errors.push(message),
  });
  return { result, createClient, writeFile, writes, logs, errors, queries };
}

function tokenService(secret: string): TokenService {
  // verifyAccessToken 은 ConfigService 를 쓰지 않는다.
  return new TokenService(
    new JwtService({ secret }),
    {} as ConfigService<never, true>,
  );
}

describe('runLoadTokensCommand', () => {
  it('시드 사장님 토큰을 발급해 파일에 쓰고, 토큰은 서버 TokenService 로 검증된다', async () => {
    const { result, writes, logs, errors, queries } = run(BASE_ENV);
    expect(await result).toBe(0);
    expect(errors).toEqual([]);

    const users = queries.find((q) => q.table === 'users');
    expect(users?.ops).toContainEqual({
      method: 'like',
      args: ['provider_id', 'seed:%'],
    });
    const trucks = queries.find((q) => q.table === 'food_trucks');
    expect(trucks?.ops).toContainEqual({
      method: 'in',
      args: ['owner_id', [12, 10, 11]],
    });

    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe(DEFAULT_LOAD_TOKENS_FILE);
    const entries = JSON.parse(writes[0].content) as LoadTokenEntry[];
    expect(
      entries.map(({ userId, foodTruckId }) => ({ userId, foodTruckId })),
    ).toEqual([
      { userId: 10, foodTruckId: 100 },
      { userId: 12, foodTruckId: 120 },
    ]);

    const verifier = tokenService(SECRET);
    for (const entry of entries) {
      await expect(verifier.verifyAccessToken(entry.token)).resolves.toBe(
        entry.userId,
      );
    }
    // 다른 키로는 검증되지 않는다.
    await expect(
      tokenService('another-secret-0123456789-abcdefghij').verifyAccessToken(
        entries[0].token,
      ),
    ).rejects.toThrow();

    // 로그에 토큰·비밀키·service_role 키가 나오지 않는다.
    const output = logs.join('\n');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain(BASE_ENV.SUPABASE_SERVICE_ROLE_KEY);
    for (const entry of entries) expect(output).not.toContain(entry.token);
  });

  it('LOAD_TOKEN_EXPIRES_IN 으로 만료를 정한다(기본 2h)', async () => {
    const decode = (content: string) => {
      const [entry] = JSON.parse(content) as LoadTokenEntry[];
      return new JwtService().decode<{ iat: number; exp: number }>(entry.token);
    };

    const byDefault = run(BASE_ENV);
    expect(await byDefault.result).toBe(0);
    const payload = decode(byDefault.writes[0].content);
    expect(payload.exp - payload.iat).toBe(2 * 60 * 60);

    const custom = run({ ...BASE_ENV, LOAD_TOKEN_EXPIRES_IN: '30m' });
    expect(await custom.result).toBe(0);
    const customPayload = decode(custom.writes[0].content);
    expect(customPayload.exp - customPayload.iat).toBe(30 * 60);
  });

  it('LOAD_TOKENS_FILE 로 출력 경로를 바꾼다', async () => {
    const { result, writes } = run({
      ...BASE_ENV,
      LOAD_TOKENS_FILE: 'tmp/tokens.json',
    });
    expect(await result).toBe(0);
    expect(writes[0].path).toBe('tmp/tokens.json');
  });

  it('NODE_ENV=production 이면 DB 에 접속하지 않고 거부한다', async () => {
    const { result, createClient, writeFile, errors } = run({
      ...BASE_ENV,
      NODE_ENV: 'production',
    });
    expect(await result).toBe(1);
    expect(createClient).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(errors[0]).toContain('NODE_ENV=production');
  });

  it('SEED_TARGET_HOST 가 SUPABASE_URL 호스트와 다르면 거부한다', async () => {
    const { result, createClient, errors } = run({
      ...BASE_ENV,
      SEED_TARGET_HOST: 'prod.supabase.co',
    });
    expect(await result).toBe(1);
    expect(createClient).not.toHaveBeenCalled();
    expect(errors[0]).toContain('SEED_TARGET_HOST');
    expect(errors[0]).not.toContain('prod.supabase.co');
  });

  it('SEED_TARGET_HOST 가 없으면 거부한다', async () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV };
    delete env.SEED_TARGET_HOST;
    const { result, createClient } = run(env);
    expect(await result).toBe(1);
    expect(createClient).not.toHaveBeenCalled();
  });

  it('시드 사용자가 0명이면 에러다', async () => {
    const { result, writeFile, errors } = run(BASE_ENV, {
      users: { data: [], error: null },
    });
    expect(await result).toBe(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect(errors[0]).toContain('시드 사용자가 없습니다');
  });

  it('트럭이 있는 시드 사용자가 없으면 에러다', async () => {
    const { result, writeFile } = run(BASE_ENV, {
      users: { data: [{ id: 1 }], error: null },
      food_trucks: { data: [], error: null },
    });
    expect(await result).toBe(1);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('DB 오류면 실패를 알리고 파일을 쓰지 않는다', async () => {
    const { result, writeFile, errors } = run(BASE_ENV, {
      users: { data: null, error: { message: 'boom', code: '42P01' } },
    });
    expect(await result).toBe(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect(errors[0]).toContain('users 조회 실패 (42P01)');
  });
});

describe('parseLoadTokensEnv', () => {
  it('JWT_ACCESS_SECRET 이 없거나 32자 미만이면 거부하고, 메시지에 값을 넣지 않는다', () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV };
    delete env.JWT_ACCESS_SECRET;
    expect(() => parseLoadTokensEnv(env)).toThrow('JWT_ACCESS_SECRET');

    const short = 'short-secret-value';
    let message = '';
    try {
      parseLoadTokensEnv({ ...BASE_ENV, JWT_ACCESS_SECRET: short });
    } catch (caught) {
      message = (caught as Error).message;
    }
    expect(message).toContain('32자 이상');
    expect(message).not.toContain(short);
  });

  it('LOAD_TOKEN_EXPIRES_IN 형식이 틀리면 거부한다', () => {
    for (const value of ['2', '2 h', '0h', '1.5h', 'abc']) {
      expect(() =>
        parseLoadTokensEnv({ ...BASE_ENV, LOAD_TOKEN_EXPIRES_IN: value }),
      ).toThrow('LOAD_TOKEN_EXPIRES_IN');
    }
  });

  it('SUPABASE_SERVICE_ROLE_KEY 가 없으면 거부한다', () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV };
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    expect(() => parseLoadTokensEnv(env)).toThrow('SUPABASE_SERVICE_ROLE_KEY');
  });
});
