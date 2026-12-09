import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  UserAlreadyExistsError,
  UsersRepository,
  type UserRow,
} from './users.repository.js';

interface Call {
  method: string;
  args: unknown[];
}

/** supabase-js 쿼리 빌더를 흉내 낸다. 호출을 기록하고, await 하면 정해 둔 결과를 돌려준다. */
function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  // 실제 Promise 에 빌더 메서드를 붙여, 어느 단계에서 await 해도 결과가 나오게 한다.
  const builder = Promise.resolve(result) as Promise<unknown> &
    Record<string, unknown>;
  for (const method of [
    'select',
    'insert',
    'update',
    'delete',
    'eq',
    'gt',
    'maybeSingle',
    'single',
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row: UserRow = {
  id: 1,
  provider: 'kakao',
  provider_id: 'kakao-123',
  nickname: '사장님',
  refresh_token_hash: 'hash',
  refresh_token_expires_at: '2026-12-21T00:00:00.000Z',
  created_at: '2026-12-07T00:00:00.000Z',
  updated_at: '2026-12-07T00:00:00.000Z',
};

describe('UsersRepository', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('findById 는 DB 행을 camelCase 도메인 모델로 바꾼다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    const user = await new UsersRepository(client).findById(1);

    expect(user).toEqual({
      id: 1,
      provider: 'kakao',
      providerId: 'kakao-123',
      nickname: '사장님',
      refreshTokenHash: 'hash',
      refreshTokenExpiresAt: new Date('2026-12-21T00:00:00.000Z'),
      createdAt: new Date('2026-12-07T00:00:00.000Z'),
      updatedAt: new Date('2026-12-07T00:00:00.000Z'),
    });
    expect(calls).toContainEqual({ method: 'from', args: ['users'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
  });

  it('findById 는 행이 없으면 null', async () => {
    const { client } = fakeClient({ data: null, error: null });

    await expect(new UsersRepository(client).findById(99)).resolves.toBeNull();
  });

  it('create 는 snake_case 로 넣는다', async () => {
    const { client, calls } = fakeClient({ data: row, error: null });

    await new UsersRepository(client).create({
      provider: 'kakao',
      providerId: 'kakao-123',
      nickname: '사장님',
    });

    expect(calls).toContainEqual({
      method: 'insert',
      args: [
        { provider: 'kakao', provider_id: 'kakao-123', nickname: '사장님' },
      ],
    });
  });

  it('create 는 unique 위반(23505)이면 원문 없이 UserAlreadyExistsError 를 던진다', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const secret =
      'duplicate key value violates unique constraint (secret detail)';
    const { client } = fakeClient({
      data: null,
      error: { message: secret, code: '23505' },
    });

    const error = await new UsersRepository(client)
      .create({ provider: 'kakao', providerId: 'kakao-123', nickname: 'n' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UserAlreadyExistsError);
    expect((error as Error).message).not.toContain('secret detail');
  });

  it('rotateRefreshToken 은 이전 해시·만료 전 조건을 건 UPDATE 한 번으로 교체한다', async () => {
    const { client, calls } = fakeClient({ data: [row], error: null });
    const expiresAt = new Date('2026-12-21T00:00:00.000Z');
    const before = new Date().toISOString();

    const user = await new UsersRepository(client).rotateRefreshToken(
      'old-hash',
      'new-hash',
      expiresAt,
    );

    expect(user?.id).toBe(1);
    expect(calls.filter((c) => c.method === 'from')).toHaveLength(1);
    expect(calls).toContainEqual({
      method: 'update',
      args: [
        {
          refresh_token_hash: 'new-hash',
          refresh_token_expires_at: expiresAt.toISOString(),
        },
      ],
    });
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['refresh_token_hash', 'old-hash'],
    });
    const gt = calls.find((c) => c.method === 'gt');
    expect(gt?.args[0]).toBe('refresh_token_expires_at');
    expect(String(gt?.args[1]) >= before).toBe(true);
    expect(calls.some((c) => c.method === 'select')).toBe(true);
  });

  it('rotateRefreshToken 은 맞는 행이 없으면 null', async () => {
    const { client } = fakeClient({ data: [], error: null });

    await expect(
      new UsersRepository(client).rotateRefreshToken('a', 'b', new Date()),
    ).resolves.toBeNull();
  });

  it('clearRefreshToken 은 해시와 만료를 NULL 로 만든다', async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await new UsersRepository(client).clearRefreshToken(1);

    expect(calls).toContainEqual({
      method: 'update',
      args: [{ refresh_token_hash: null, refresh_token_expires_at: null }],
    });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 1] });
  });

  it('delete 는 id 조건으로 지우고, 지운 행이 0개여도(에러 없음) resolve', async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await expect(
      new UsersRepository(client).delete(99),
    ).resolves.toBeUndefined();
    expect(calls).toContainEqual({ method: 'delete', args: [] });
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 99] });
  });

  it.each<[string, (repo: UsersRepository) => Promise<unknown>]>([
    ['findById', (repo) => repo.findById(1)],
    ['findByProvider', (repo) => repo.findByProvider('google', 'g-1')],
    [
      'create',
      (repo) =>
        repo.create({ provider: 'kakao', providerId: 'k', nickname: 'n' }),
    ],
    ['setRefreshToken', (repo) => repo.setRefreshToken(1, 'h', new Date())],
    [
      'rotateRefreshToken',
      (repo) => repo.rotateRefreshToken('a', 'b', new Date()),
    ],
    ['clearRefreshToken', (repo) => repo.clearRefreshToken(1)],
    ['delete', (repo) => repo.delete(1)],
  ])(
    '%s 는 Supabase 오류를 원문 없이 InternalServerErrorException 으로 바꾼다',
    async (_name, run) => {
      const secret = 'relation "users" does not exist (secret detail)';
      const { client } = fakeClient({
        data: null,
        error: { message: secret, code: '42P01' },
      });

      const error = await run(new UsersRepository(client)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as Error).message).not.toContain('secret detail');
      expect(
        JSON.stringify((error as InternalServerErrorException).getResponse()),
      ).not.toContain('secret detail');
    },
  );
});
