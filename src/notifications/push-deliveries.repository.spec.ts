import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CLAIM_PUSH_DELIVERIES_RPC,
  INVALID_CLAIM_LIMIT,
  PUSH_DELIVERIES_TABLE,
  PushDeliveriesRepository,
  PushDeliveryQueueError,
} from './push-deliveries.repository.js';

interface Call {
  method: string;
  args: unknown[];
}

type Result = { data?: unknown; error: unknown };

/**
 * supabase-js 의 from(...) 쿼리 빌더와 rpc 를 흉내 낸다. 호출을 기록한다.
 * 결과는 `results` 를 앞에서부터 하나씩 쓴다(쿼리 하나 = from 또는 rpc 하나). 다 쓰면 마지막 것을 다시 쓴다.
 * `insert` 결과는 `insertResult` 가 있으면 넣은 값으로 정한다(한 행씩 다시 넣기 확인용).
 */
function fakeClient(
  results: Result[],
  insertResult?: (rows: unknown) => Result,
) {
  const calls: Call[] = [];
  let next = 0;
  const takeResult = () => results[Math.min(next++, results.length - 1)];
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      let result = takeResult();
      // 체인 호출(insert 등)은 동기라, 결과는 그 뒤(마이크로태스크)에 정해진 값으로 resolve 한다.
      const builder = new Promise<Result>((resolve) => {
        queueMicrotask(() => resolve(result));
      }) as Promise<Result> & Record<string, unknown>;
      for (const method of ['insert', 'delete', 'update', 'eq']) {
        builder[method] = (...args: unknown[]) => {
          calls.push({ method, args });
          if (method === 'insert' && insertResult) {
            result = insertResult(args[0]);
          }
          return builder;
        };
      }
      return builder;
    },
    rpc: (fn: string, params: unknown) => {
      calls.push({ method: 'rpc', args: [fn, params] });
      return Promise.resolve(takeResult());
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const ENDPOINT =
  'https://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuvwxyz0123';
const PAYLOAD = { type: 'truck_opened', food_truck_id: 3 };
const DB_ERROR = { code: 'XX000', message: 'boom' };
const FK_ERROR = {
  code: '23503',
  message:
    'insert or update on table "push_deliveries" violates foreign key constraint',
};

describe('PushDeliveriesRepository', () => {
  it('테이블·함수 이름', () => {
    expect(PUSH_DELIVERIES_TABLE).toBe('push_deliveries');
    expect(CLAIM_PUSH_DELIVERIES_RPC).toBe('claim_push_deliveries');
  });

  describe('enqueue', () => {
    it('구독마다 한 행씩 같은 payload 로 한 번에 넣고 넣은 수를 돌려준다', async () => {
      const { client, calls } = fakeClient([{ error: null }]);

      await expect(
        new PushDeliveriesRepository(client).enqueue([1, 2, 3], PAYLOAD),
      ).resolves.toBe(3);
      expect(calls).toEqual([
        { method: 'from', args: ['push_deliveries'] },
        {
          method: 'insert',
          args: [
            [
              { push_subscription_id: 1, payload: PAYLOAD },
              { push_subscription_id: 2, payload: PAYLOAD },
              { push_subscription_id: 3, payload: PAYLOAD },
            ],
          ],
        },
      ]);
    });

    it('대상이 없으면 DB 를 부르지 않고 0 이다', async () => {
      const { client, calls } = fakeClient([{ error: null }]);

      await expect(
        new PushDeliveriesRepository(client).enqueue([], PAYLOAD),
      ).resolves.toBe(0);
      expect(calls).toEqual([]);
    });

    it('DB 오류면 PushDeliveryQueueError(주소 모양 값은 가림)를 던진다', async () => {
      const { client } = fakeClient([
        { error: { code: 'XX000', message: `boom ${ENDPOINT}` } },
      ]);

      const error = await new PushDeliveriesRepository(client)
        .enqueue([1], PAYLOAD)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(PushDeliveryQueueError);
      expect((error as Error).message).toBe(
        'push_deliveries.enqueue 실패: code=XX000 message=boom [url]',
      );
    });

    it('그 사이에 지워진 구독이 있어 외래 키 위반이면 한 행씩 다시 넣고 지워진 구독은 건너뛴다', async () => {
      const { client, calls } = fakeClient([{ error: null }], (rows) => {
        if (Array.isArray(rows)) {
          return { error: FK_ERROR };
        }
        return (rows as { push_subscription_id: number })
          .push_subscription_id === 2
          ? { error: FK_ERROR }
          : { error: null };
      });

      await expect(
        new PushDeliveriesRepository(client).enqueue([1, 2, 3], PAYLOAD),
      ).resolves.toBe(2);
      const singleInserts = calls
        .filter((call) => call.method === 'insert')
        .slice(1)
        .map((call) => call.args[0]);
      expect(singleInserts).toEqual([
        { push_subscription_id: 1, payload: PAYLOAD },
        { push_subscription_id: 2, payload: PAYLOAD },
        { push_subscription_id: 3, payload: PAYLOAD },
      ]);
    });

    it('한 행씩 다시 넣다가 외래 키 위반이 아닌 오류면 PushDeliveryQueueError 를 던진다', async () => {
      const { client } = fakeClient([{ error: null }], (rows) =>
        Array.isArray(rows) ? { error: FK_ERROR } : { error: DB_ERROR },
      );

      await expect(
        new PushDeliveriesRepository(client).enqueue([1, 2], PAYLOAD),
      ).rejects.toBeInstanceOf(PushDeliveryQueueError);
    });
  });

  describe('claim', () => {
    it('claim_push_deliveries 를 p_limit·p_lease_seconds 로 부르고 행을 바꿔 돌려준다(숫자 문자열·시각 문자열 포함)', async () => {
      const { client, calls } = fakeClient([
        {
          data: [
            {
              id: '11',
              push_subscription_id: '7',
              endpoint: ENDPOINT,
              p256dh: 'p256dh-7',
              auth: 'auth-7',
              payload: PAYLOAD,
              attempts: 2,
              created_at: '2026-12-09T00:00:00+00:00',
              remaining_ttl_seconds: '3000',
            },
          ],
          error: null,
        },
      ]);

      await expect(
        new PushDeliveriesRepository(client).claim(50, 60),
      ).resolves.toEqual([
        {
          id: 11,
          pushSubscriptionId: 7,
          endpoint: ENDPOINT,
          p256dh: 'p256dh-7',
          auth: 'auth-7',
          payload: PAYLOAD,
          attempts: 2,
          createdAt: new Date('2026-12-09T00:00:00.000Z'),
          remainingTtlSeconds: 3000,
        },
      ]);
      expect(calls).toEqual([
        {
          method: 'rpc',
          args: ['claim_push_deliveries', { p_limit: 50, p_lease_seconds: 60 }],
        },
      ]);
    });

    it('결과가 null 이면 빈 배열이다', async () => {
      const { client } = fakeClient([{ data: null, error: null }]);

      await expect(
        new PushDeliveriesRepository(client).claim(50, 60),
      ).resolves.toEqual([]);
    });

    it('DB 오류면 PushDeliveryQueueError 를 던지고, 거절 토큰은 그대로 담는다', async () => {
      const { client } = fakeClient([
        { data: null, error: { code: 'P0001', message: INVALID_CLAIM_LIMIT } },
      ]);

      await expect(
        new PushDeliveriesRepository(client).claim(0, 60),
      ).rejects.toThrow(
        'push_deliveries.claim 실패: code=P0001 message=INVALID_CLAIM_LIMIT',
      );
    });
  });

  describe('delete', () => {
    it('id 와 잡았을 때의 attempts 가 같은 행만 지운다', async () => {
      const { client, calls } = fakeClient([{ error: null }]);

      await new PushDeliveriesRepository(client).delete({
        id: 11,
        attempts: 2,
      });

      expect(calls).toEqual([
        { method: 'from', args: ['push_deliveries'] },
        { method: 'delete', args: [] },
        { method: 'eq', args: ['id', 11] },
        { method: 'eq', args: ['attempts', 2] },
      ]);
    });

    it('DB 오류면 PushDeliveryQueueError 를 던진다', async () => {
      const { client } = fakeClient([{ error: DB_ERROR }]);

      await expect(
        new PushDeliveriesRepository(client).delete({ id: 11, attempts: 2 }),
      ).rejects.toThrow('push_deliveries.delete 실패: code=XX000 message=boom');
    });
  });

  describe('scheduleRetry', () => {
    it('next_attempt_at 을 미루고 임대를 풀되, 잡았을 때의 attempts 가 같은 행만 바꾼다', async () => {
      const { client, calls } = fakeClient([{ error: null }]);
      const at = new Date('2026-12-09T00:00:30.000Z');

      await new PushDeliveriesRepository(client).scheduleRetry(
        { id: 11, attempts: 1 },
        at,
      );

      expect(calls).toEqual([
        { method: 'from', args: ['push_deliveries'] },
        {
          method: 'update',
          args: [
            { next_attempt_at: '2026-12-09T00:00:30.000Z', locked_until: null },
          ],
        },
        { method: 'eq', args: ['id', 11] },
        { method: 'eq', args: ['attempts', 1] },
      ]);
    });

    it('DB 오류면 PushDeliveryQueueError 를 던진다', async () => {
      const { client } = fakeClient([{ error: DB_ERROR }]);

      await expect(
        new PushDeliveriesRepository(client).scheduleRetry(
          { id: 11, attempts: 1 },
          new Date(),
        ),
      ).rejects.toBeInstanceOf(PushDeliveryQueueError);
    });
  });
});
