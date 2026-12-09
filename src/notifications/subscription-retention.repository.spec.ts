import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MockInstance } from 'vitest';
import {
  PURGE_STALE_SUBSCRIPTIONS_RPC,
  SubscriptionPurgeError,
  SubscriptionRetentionRepository,
} from './subscription-retention.repository.js';

/** supabase-js 의 rpc 만 흉내 낸다. 호출을 기록하고 정해 둔 결과를 돌려준다. */
function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: { fn: string; params: unknown }[] = [];
  const client = {
    rpc: (fn: string, params: unknown) => {
      calls.push({ fn, params });
      return Promise.resolve(result);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('SubscriptionRetentionRepository', () => {
  let errorLog: MockInstance;

  beforeEach(() => {
    errorLog = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('purge_stale_subscriptions 를 p_days 로 부르고 지운 수를 돌려준다', async () => {
    const { client, calls } = fakeClient({
      data: [{ nearby_deleted: 3, push_deleted: 2 }],
      error: null,
    });

    await expect(
      new SubscriptionRetentionRepository(client).purgeStaleSubscriptions(90),
    ).resolves.toEqual({ nearbyDeleted: 3, pushDeleted: 2 });
    expect(PURGE_STALE_SUBSCRIPTIONS_RPC).toBe('purge_stale_subscriptions');
    expect(calls).toEqual([
      { fn: 'purge_stale_subscriptions', params: { p_days: 90 } },
    ]);
  });

  it('결과가 단일 객체이거나 수가 문자열이어도 숫자로 바꾼다', async () => {
    const { client } = fakeClient({
      data: { nearby_deleted: '0', push_deleted: '7' },
      error: null,
    });

    await expect(
      new SubscriptionRetentionRepository(client).purgeStaleSubscriptions(30),
    ).resolves.toEqual({ nearbyDeleted: 0, pushDeleted: 7 });
  });

  it.each<[string, unknown]>([
    ['빈 배열', []],
    ['null', null],
  ])('결과가 %s 이면 SubscriptionPurgeError', async (_label, data) => {
    const { client } = fakeClient({ data, error: null });

    await expect(
      new SubscriptionRetentionRepository(client).purgeStaleSubscriptions(90),
    ).rejects.toBeInstanceOf(SubscriptionPurgeError);
    expect(errorLog).toHaveBeenCalledWith(
      'purge_stale_subscriptions 실패: code=- message=결과 행이 없음',
    );
  });

  it('INVALID_RETENTION_DAYS 거절이면 토큰을 그대로 로그로 남기고 SubscriptionPurgeError 를 던진다', async () => {
    const { client } = fakeClient({
      data: null,
      error: { code: 'P0001', message: 'INVALID_RETENTION_DAYS' },
    });

    await expect(
      new SubscriptionRetentionRepository(client).purgeStaleSubscriptions(0),
    ).rejects.toBeInstanceOf(SubscriptionPurgeError);
    expect(errorLog).toHaveBeenCalledWith(
      'purge_stale_subscriptions 실패: code=P0001 message=INVALID_RETENTION_DAYS',
    );
  });

  it('그 밖의 DB 오류는 주소·키처럼 보이는 값을 가려 로그로 남기고 SubscriptionPurgeError 를 던진다', async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        code: '57014',
        message:
          'canceling statement https://fcm.googleapis.com/fcm/send/abc BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4',
      },
    });

    await expect(
      new SubscriptionRetentionRepository(client).purgeStaleSubscriptions(90),
    ).rejects.toBeInstanceOf(SubscriptionPurgeError);
    expect(errorLog).toHaveBeenCalledWith(
      'purge_stale_subscriptions 실패: code=57014 message=canceling statement [url] [redacted]',
    );
  });
});
