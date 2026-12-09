import { InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MockInstance } from 'vitest';
import { WebPushError } from 'web-push';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { NotificationsRepository } from './notifications.repository.js';
import {
  type ClaimedDelivery,
  type DeliveryRef,
  type PushDeliveriesRepository,
  PushDeliveryQueueError,
} from './push-deliveries.repository.js';
import {
  OPEN_NOTIFICATION_TTL_SECONDS,
  PUSH_DELIVERY_BATCH_SIZE,
  PUSH_DELIVERY_LEASE_SECONDS,
  PUSH_DELIVERY_MAX_ATTEMPTS,
  PUSH_DELIVERY_MAX_BATCHES_PER_TICK,
  PUSH_DELIVERY_POLL_INTERVAL_MS,
  PUSH_DELIVERY_RETRY_DELAYS_MS,
  PUSH_DELIVERY_SHUTDOWN_WAIT_MS,
  PUSH_REQUEST_TIMEOUT_MS,
  PUSH_SEND_CONCURRENCY,
  PushDeliveryWorker,
} from './push-delivery.worker.js';
import type { PushSender } from './push-sender.js';

const VAPID = {
  VAPID_SUBJECT: 'mailto:test@example.com',
  VAPID_PUBLIC_KEY: 'test-public-key',
  VAPID_PRIVATE_KEY: 'test-private-key-do-not-log',
};

const NOW = new Date('2026-12-09T03:00:00.000Z');

const PAYLOAD = {
  type: 'truck_opened',
  food_truck_id: 3,
  title: '타코야끼 달인 오픈',
  body: '행복아파트 정문 앞',
  url: 'https://front.example.com/t/a1b2c3d4e5',
};

/** 잡힌 발송. 기본: 방금 만든 첫 시도 */
function delivery(
  id: number,
  overrides: Partial<ClaimedDelivery> = {},
): ClaimedDelivery {
  return {
    id,
    pushSubscriptionId: 100 + id,
    endpoint: `https://fcm.googleapis.com/fcm/send/token-${id}`,
    p256dh: `p256dh-${id}`,
    auth: `auth-${id}`,
    payload: PAYLOAD,
    attempts: 1,
    createdAt: new Date(NOW),
    remainingTtlSeconds: 3600,
    ...overrides,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(
  options: {
    /** claim 할 때마다 앞에서부터 하나씩 돌려준다(다 쓰면 빈 배치). Error 면 거절한다. */
    batches?: (ClaimedDelivery[] | Error)[];
    send?: PushSender['send'];
    deleteError?: Error;
    retryError?: Error;
    deleteSubscriptionError?: Error;
    config?: ConfigService<EnvironmentVariables, true>;
  } = {},
) {
  const batches = [...(options.batches ?? [])];
  const claim = vi.fn<PushDeliveriesRepository['claim']>(() => {
    const next = batches.shift() ?? [];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const remove = vi.fn<(ref: DeliveryRef) => Promise<void>>(() =>
    options.deleteError
      ? Promise.reject(options.deleteError)
      : Promise.resolve(),
  );
  const scheduleRetry = vi.fn<
    (ref: DeliveryRef, nextAttemptAt: Date) => Promise<void>
  >(() =>
    options.retryError ? Promise.reject(options.retryError) : Promise.resolve(),
  );
  const deletePushSubscription = vi.fn<(id: number) => Promise<void>>(() =>
    options.deleteSubscriptionError
      ? Promise.reject(options.deleteSubscriptionError)
      : Promise.resolve(),
  );
  const send = vi.fn<PushSender['send']>(
    options.send ?? (() => Promise.resolve({ statusCode: 201 })),
  );
  const config =
    options.config ??
    (new ConfigService(VAPID) as ConfigService<EnvironmentVariables, true>);
  const worker = new PushDeliveryWorker(
    {
      claim,
      delete: remove,
      scheduleRetry,
    } as unknown as PushDeliveriesRepository,
    { deletePushSubscription } as unknown as NotificationsRepository,
    { send },
    config,
  );
  return {
    worker,
    claim,
    remove,
    scheduleRetry,
    deletePushSubscription,
    send,
  };
}

const sentEndpoints = (send: ReturnType<typeof setup>['send']) =>
  send.mock.calls.map(([subscription]) => subscription.endpoint);

const removedIds = (remove: ReturnType<typeof setup>['remove']) =>
  remove.mock.calls.map(([ref]) => ref.id);

describe('PushDeliveryWorker', () => {
  let logs: {
    log: MockInstance<Logger['log']>;
    warn: MockInstance<Logger['warn']>;
    error: MockInstance<Logger['error']>;
  };

  /** 모든 로그 문장(비밀 값·endpoint 원문이 없는지 확인용) */
  const allLogText = () =>
    [...logs.log.mock.calls, ...logs.warn.mock.calls, ...logs.error.mock.calls]
      .map((args) => args.map(String).join(' '))
      .join('\n');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    logs = {
      log: vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined),
      warn: vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined),
      error: vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('설정값: 2초마다, 50개씩 120초 임대, 최대 3번(30초·2분 뒤 다시), 1시간 TTL, 동시 10개, 종료 대기 5초', () => {
    expect(PUSH_DELIVERY_POLL_INTERVAL_MS).toBe(2000);
    expect(PUSH_DELIVERY_BATCH_SIZE).toBe(50);
    expect(PUSH_DELIVERY_LEASE_SECONDS).toBe(120);
    expect(PUSH_DELIVERY_MAX_ATTEMPTS).toBe(3);
    expect(PUSH_DELIVERY_RETRY_DELAYS_MS).toEqual([30_000, 120_000]);
    expect(OPEN_NOTIFICATION_TTL_SECONDS).toBe(3600);
    expect(PUSH_SEND_CONCURRENCY).toBe(10);
    expect(PUSH_REQUEST_TIMEOUT_MS).toBe(10_000);
    expect(PUSH_DELIVERY_SHUTDOWN_WAIT_MS).toBe(5000);
    // 한 배치의 최악 시간(50 ÷ 10 × 10초)의 두 배 이상으로 임대가 넉넉하다.
    expect(PUSH_DELIVERY_LEASE_SECONDS * 1000).toBeGreaterThanOrEqual(
      2 *
        (PUSH_DELIVERY_BATCH_SIZE / PUSH_SEND_CONCURRENCY) *
        PUSH_REQUEST_TIMEOUT_MS,
    );
  });

  describe('주기 실행', () => {
    it('만들기만 하면 아무것도 부르지 않는다(타이머 없음)', async () => {
      const { claim } = setup();

      await vi.advanceTimersByTimeAsync(10_000);

      expect(claim).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('start 하면 바로 한 번, 그 뒤 2초마다 50개·120초 임대로 큐를 확인한다', async () => {
      const { worker, claim } = setup();

      worker.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(claim).toHaveBeenCalledTimes(1);
      expect(claim).toHaveBeenLastCalledWith(50, 120);

      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS - 1);
      expect(claim).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(claim).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS * 3);
      expect(claim).toHaveBeenCalledTimes(5);

      await worker.onModuleDestroy();
    });

    it('start 를 두 번 불러도 타이머는 하나다', async () => {
      const { worker, claim } = setup();

      worker.start();
      worker.start();
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS);

      expect(vi.getTimerCount()).toBe(1);
      expect(claim).toHaveBeenCalledTimes(2);
      await worker.onModuleDestroy();
    });

    it('타이머는 unref 라 프로세스 종료를 막지 않는다', async () => {
      const unref = vi.fn();
      vi.spyOn(globalThis, 'setInterval').mockReturnValue({
        unref,
      } as unknown as ReturnType<typeof setInterval>);
      const clearIntervalSpy = vi
        .spyOn(globalThis, 'clearInterval')
        .mockImplementation(() => undefined);
      const { worker } = setup();

      worker.start();
      await worker.onModuleDestroy();

      expect(unref).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });

    it('이전 실행이 끝나지 않았으면 이번 실행은 건너뛴다(중복 실행 방지)', async () => {
      const gate = deferred<unknown>();
      const { worker, claim, send } = setup({
        batches: [[delivery(1)]],
        send: () => gate.promise,
      });

      worker.start();
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS * 5);
      const second = worker.runOnce();
      await vi.advanceTimersByTimeAsync(0);

      expect(claim).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);

      gate.resolve({});
      await second;
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS);
      expect(claim).toHaveBeenCalledTimes(2);
      await worker.onModuleDestroy();
    });

    it('잡은 수가 배치 크기(50)면 바로 다음 배치를 잡고, 모자라면 멈춘다', async () => {
      const full = Array.from({ length: PUSH_DELIVERY_BATCH_SIZE }, (_, i) =>
        delivery(i + 1),
      );
      const { worker, claim, send } = setup({
        batches: [full, [delivery(99)]],
      });

      await worker.runOnce();

      expect(claim).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenCalledTimes(PUSH_DELIVERY_BATCH_SIZE + 1);
    });

    it(`가득 찬 배치가 계속되어도 한 번에 최대 ${PUSH_DELIVERY_MAX_BATCHES_PER_TICK}배치까지만 처리한다`, async () => {
      const full = () =>
        Array.from({ length: PUSH_DELIVERY_BATCH_SIZE }, (_, i) =>
          delivery(i + 1),
        );
      const { worker, claim } = setup({
        batches: Array.from({ length: 30 }, full),
      });

      await worker.runOnce();

      expect(claim).toHaveBeenCalledTimes(PUSH_DELIVERY_MAX_BATCHES_PER_TICK);
    });

    it('큐가 비어 있으면 로그를 남기지 않는다(2초마다 로그가 쌓이지 않게)', async () => {
      const { worker } = setup();

      await worker.runOnce();

      expect(logs.log).not.toHaveBeenCalled();
    });

    it('큐 확인이 실패하면 거절하지 않고, 연속 실패는 한 번만 로그를 남기고 복구되면 알린다', async () => {
      const failure = new PushDeliveryQueueError('claim', {
        code: '08006',
        message: 'connection lost',
      });
      const { worker, send } = setup({
        batches: [failure, failure, failure, [delivery(1)]],
      });

      await expect(worker.runOnce()).resolves.toBeUndefined();
      await worker.runOnce();
      await worker.runOnce();
      expect(logs.error).toHaveBeenCalledTimes(1);
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('code=08006 message=connection lost'),
      );

      await worker.runOnce();
      expect(logs.log).toHaveBeenCalledWith('발송 큐 확인 복구');
      expect(send).toHaveBeenCalledTimes(1);
    });
  });

  describe('발송', () => {
    it('web-push 옵션(남은 TTL·타임아웃·VAPID)과 payload JSON 으로 보내고, 성공하면 잡았을 때의 attempts 로 행을 지운다', async () => {
      const { worker, send, remove, scheduleRetry, deletePushSubscription } =
        setup({ batches: [[delivery(1, { attempts: 2 })]] });

      await worker.runOnce();

      expect(send).toHaveBeenCalledTimes(1);
      const [subscription, payload, options] = send.mock.calls[0];
      expect(subscription).toEqual({
        endpoint: 'https://fcm.googleapis.com/fcm/send/token-1',
        keys: { p256dh: 'p256dh-1', auth: 'auth-1' },
      });
      expect(JSON.parse(payload)).toEqual(PAYLOAD);
      expect(options).toEqual({
        TTL: OPEN_NOTIFICATION_TTL_SECONDS,
        timeout: PUSH_REQUEST_TIMEOUT_MS,
        vapidDetails: {
          subject: VAPID.VAPID_SUBJECT,
          publicKey: VAPID.VAPID_PUBLIC_KEY,
          privateKey: VAPID.VAPID_PRIVATE_KEY,
        },
      });
      expect(remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, attempts: 2 }),
      );
      expect(scheduleRetry).not.toHaveBeenCalled();
      expect(deletePushSubscription).not.toHaveBeenCalled();
      expect(logs.log).toHaveBeenCalledWith(
        '오픈 알림 발송: 잡음=1 성공=1 만료 삭제=0 재시도 예약=0 포기=0 기한 지남=0 건너뜀=0 오류=0',
      );
    });

    it('푸시 서비스 TTL 은 DB 가 계산한 남은 시간이고 1시간을 넘지 않는다(오픈 뒤 1시간이 지나면 푸시 서비스도 버린다)', async () => {
      const { worker, send } = setup({
        batches: [
          [
            delivery(1, { remainingTtlSeconds: 3000 }),
            delivery(2, { remainingTtlSeconds: 1 }),
            // 범위를 벗어난 값이 와도 3600 으로 자른다.
            delivery(3, { remainingTtlSeconds: 5000 }),
            delivery(4, { remainingTtlSeconds: 1.9 }),
          ],
        ],
      });

      await worker.runOnce();

      expect(send.mock.calls.map(([, , options]) => options.TTL)).toEqual([
        3000, 1, 3600, 1,
      ]);
    });

    it('남은 시간은 서버 시계가 아니라 DB 값만 본다(서버 시계가 앞서도 보낸다)', async () => {
      vi.setSystemTime(new Date(NOW.getTime() + 2 * 3600_000));
      const { worker, send } = setup({
        batches: [[delivery(1, { remainingTtlSeconds: 600 })]],
      });

      await worker.runOnce();

      expect(send.mock.calls.map(([, , options]) => options.TTL)).toEqual([
        600,
      ]);
    });

    it('만든 지 1시간이 지난 행(남은 시간 0)은 보내지 않고 지운다', async () => {
      const { worker, send, remove } = setup({
        batches: [
          [
            delivery(1, { remainingTtlSeconds: 0 }),
            delivery(2, { remainingTtlSeconds: 0.5 }),
            delivery(3),
          ],
        ],
      });

      await worker.runOnce();

      expect(sentEndpoints(send)).toEqual([delivery(3).endpoint]);
      expect(removedIds(remove).sort((a, b) => a - b)).toEqual([1, 2, 3]);
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining(
          '잡음=3 성공=1 만료 삭제=0 재시도 예약=0 포기=0 기한 지남=2',
        ),
      );
    });

    it.each([404, 410])(
      '푸시 서비스가 %i 이면 그 브라우저 구독을 지운다(발송 행은 cascade 로 함께 지워진다)',
      async (statusCode) => {
        const { worker, deletePushSubscription, remove, scheduleRetry } = setup(
          {
            batches: [[delivery(1), delivery(2)]],
            send: (subscription) =>
              subscription.endpoint === delivery(2).endpoint
                ? Promise.reject(
                    new WebPushError(
                      'Received unexpected response code',
                      statusCode,
                      {},
                      'gone',
                      subscription.endpoint,
                    ),
                  )
                : Promise.resolve({}),
          },
        );

        await worker.runOnce();

        expect(deletePushSubscription).toHaveBeenCalledTimes(1);
        expect(deletePushSubscription).toHaveBeenCalledWith(102);
        expect(removedIds(remove)).toEqual([1]);
        expect(scheduleRetry).not.toHaveBeenCalled();
        expect(logs.log).toHaveBeenCalledWith(
          expect.stringContaining('잡음=2 성공=1 만료 삭제=1 재시도 예약=0'),
        );
      },
    );

    it('만료 구독 삭제가 실패하면 일반 실패처럼 다시 시도하도록 미룬다', async () => {
      const { worker, scheduleRetry } = setup({
        batches: [[delivery(1)]],
        send: () => Promise.reject(new WebPushError('Gone', 410, {}, '', '')),
        deleteSubscriptionError: new InternalServerErrorException(),
      });

      await worker.runOnce();

      expect(scheduleRetry).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, attempts: 1 }),
        new Date(NOW.getTime() + 30_000),
      );
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('만료 구독 삭제 실패: deliveryId=1'),
      );
    });

    it.each([
      [1, 30_000],
      [2, 120_000],
    ])(
      '그 밖 실패(429·500·네트워크 오류)는 %i번째 시도면 %ims 뒤로 미루고 임대를 푼다',
      async (attempts, delayMs) => {
        const errors = [
          new WebPushError('Too many', 429, {}, '', delivery(1).endpoint),
          new WebPushError('Server error', 500, {}, '', delivery(2).endpoint),
          new Error(`connect ECONNREFUSED ${delivery(3).endpoint}`),
        ];
        const { worker, scheduleRetry, remove, deletePushSubscription } = setup(
          {
            batches: [[1, 2, 3].map((id) => delivery(id, { attempts }))],
            send: (subscription) => {
              const index =
                Number(subscription.endpoint.split('token-')[1]) - 1;
              return Promise.reject(errors[index]);
            },
          },
        );

        await worker.runOnce();

        expect(scheduleRetry).toHaveBeenCalledTimes(3);
        for (const [ref, at] of scheduleRetry.mock.calls) {
          expect(ref.attempts).toBe(attempts);
          expect(at).toEqual(new Date(NOW.getTime() + delayMs));
        }
        expect(remove).not.toHaveBeenCalled();
        expect(deletePushSubscription).not.toHaveBeenCalled();
        expect(logs.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `deliveryId=1 subscriptionId=101 시도=${attempts}/3 host=fcm.googleapis.com status=429`,
          ),
        );
        expect(logs.log).toHaveBeenCalledWith(
          expect.stringContaining(
            '잡음=3 성공=0 만료 삭제=0 재시도 예약=3 포기=0',
          ),
        );
      },
    );

    it('3번째 시도도 실패하면 포기하고 행을 지운다', async () => {
      const { worker, scheduleRetry, remove } = setup({
        batches: [[delivery(1, { attempts: 3 })]],
        send: () =>
          Promise.reject(new WebPushError('Server error', 503, {}, '', '')),
      });

      await worker.runOnce();

      expect(scheduleRetry).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, attempts: 3 }),
      );
      expect(logs.warn).toHaveBeenCalledWith(
        '오픈 알림 포기: deliveryId=1 subscriptionId=101 시도 3회 모두 실패',
      );
      expect(logs.log).toHaveBeenCalledWith(
        expect.stringContaining('재시도 예약=0 포기=1'),
      );
    });

    it('이전 작업자가 마지막 시도 중에 멈춰 다시 잡힌 행(attempts > 3)은 보내지 않고 지운다', async () => {
      const { worker, send, remove } = setup({
        batches: [[delivery(1, { attempts: 4 })]],
      });

      await worker.runOnce();

      expect(send).not.toHaveBeenCalled();
      expect(removedIds(remove)).toEqual([1]);
      expect(logs.log).toHaveBeenCalledWith(expect.stringContaining('포기=1'));
    });

    it('발송기가 동기 예외를 던져도(잘못된 키) 그 발송만 실패로 처리하고 나머지는 보낸다', async () => {
      const { worker, send, scheduleRetry, remove } = setup({
        batches: [[delivery(1), delivery(2)]],
        send: (subscription) => {
          if (subscription.endpoint === delivery(1).endpoint) {
            throw new Error('The subscription p256dh value should be 65 bytes');
          }
          return Promise.resolve({});
        },
      });

      await expect(worker.runOnce()).resolves.toBeUndefined();

      expect(send).toHaveBeenCalledTimes(2);
      expect(scheduleRetry.mock.calls.map(([ref]) => ref.id)).toEqual([1]);
      expect(removedIds(remove)).toEqual([2]);
    });

    it.each([
      ['http 주소', 'http://fcm.googleapis.com/fcm/send/x'],
      ['허용 목록 밖 호스트', 'https://evil.example.com/push'],
      ['내부망 IP', 'https://169.254.169.254/latest/meta-data'],
      ['포트 지정', 'https://fcm.googleapis.com:8443/fcm/send/x'],
    ])(
      '저장된 endpoint 가 허용 목록 밖이면(%s) 보내지 않고 행을 지운다(다시 시도하지 않음)',
      async (_label, endpoint) => {
        const { worker, send, remove, scheduleRetry } = setup({
          batches: [[delivery(1, { endpoint }), delivery(2)]],
        });

        await worker.runOnce();

        expect(sentEndpoints(send)).toEqual([delivery(2).endpoint]);
        expect(removedIds(remove).sort((a, b) => a - b)).toEqual([1, 2]);
        expect(scheduleRetry).not.toHaveBeenCalled();
        expect(logs.log).toHaveBeenCalledWith(
          expect.stringContaining(
            '잡음=2 성공=1 만료 삭제=0 재시도 예약=0 포기=0 기한 지남=0 건너뜀=1',
          ),
        );
        expect(allLogText()).not.toContain(endpoint);
      },
    );

    it('로그에 endpoint·키·VAPID 비밀키 원문을 남기지 않는다', async () => {
      const { worker } = setup({
        batches: [[delivery(1), delivery(2, { attempts: 3 })]],
        send: (subscription) =>
          Promise.reject(
            new Error(
              `connect ECONNREFUSED ${subscription.endpoint} ${subscription.keys.p256dh}`,
            ),
          ),
      });

      await worker.runOnce();

      const text = allLogText();
      for (const id of [1, 2]) {
        expect(text).not.toContain(delivery(id).endpoint);
        expect(text).not.toContain(`token-${id}`);
        expect(text).not.toContain(`auth-${id}`);
      }
      expect(text).not.toContain(VAPID.VAPID_PRIVATE_KEY);
    });

    it('결과를 큐에 쓰지 못하면(삭제·재시도 예약 실패) 오류로 세고 다른 발송은 계속한다', async () => {
      const queueError = new PushDeliveryQueueError('delete', {
        code: 'XX000',
        message: 'boom',
      });
      const { worker, send } = setup({
        batches: [[delivery(1), delivery(2)]],
        send: (subscription) =>
          subscription.endpoint === delivery(1).endpoint
            ? Promise.resolve({})
            : Promise.reject(new Error('socket hang up')),
        deleteError: queueError,
        retryError: queueError,
      });

      await expect(worker.runOnce()).resolves.toBeUndefined();

      expect(send).toHaveBeenCalledTimes(2);
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining(
          '발송 행 삭제 실패(임대가 끝난 뒤 다시 처리): deliveryId=1',
        ),
      );
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining(
          '재시도 예약 실패(임대가 끝난 뒤 다시 처리): deliveryId=2',
        ),
      );
      expect(logs.log).toHaveBeenCalledWith(expect.stringContaining('오류=2'));
    });

    it(`동시에 ${PUSH_SEND_CONCURRENCY}개를 넘겨 보내지 않고, 모두 보낸다`, async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const { worker, send, remove } = setup({
        batches: [Array.from({ length: 35 }, (_, i) => delivery(i + 1))],
        send: async () => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 1));
          inFlight -= 1;
          return {};
        },
      });

      const run = worker.runOnce();
      await vi.advanceTimersByTimeAsync(10);
      await run;

      expect(send).toHaveBeenCalledTimes(35);
      expect(remove).toHaveBeenCalledTimes(35);
      expect(maxInFlight).toBe(PUSH_SEND_CONCURRENCY);
    });

    it('설정 읽기가 실패하면 그 배치를 멈추고 로그만 남긴다(행은 임대가 끝난 뒤 다시 잡힌다)', async () => {
      const config = new ConfigService(VAPID) as ConfigService<
        EnvironmentVariables,
        true
      >;
      vi.spyOn(config, 'get').mockImplementation(() => {
        throw new Error('config broken');
      });
      const { worker, send, remove } = setup({
        batches: [[delivery(1)]],
        config,
      });

      await expect(worker.runOnce()).resolves.toBeUndefined();

      expect(send).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(logs.error).toHaveBeenCalledWith(
        expect.stringContaining('발송 배치 중단: config broken'),
      );
    });
  });

  describe('종료', () => {
    it('진행 중인 배치가 없으면 바로 끝나고 타이머를 해제한다', async () => {
      const { worker, claim } = setup();
      worker.start();
      await vi.advanceTimersByTimeAsync(0);

      await worker.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS * 5);

      expect(claim).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('진행 중인 배치가 끝날 때까지 기다리고, 다음 배치는 잡지 않는다', async () => {
      const gate = deferred<unknown>();
      const full = Array.from({ length: PUSH_DELIVERY_BATCH_SIZE }, (_, i) =>
        delivery(i + 1),
      );
      const { worker, claim, remove } = setup({
        batches: [full, full],
        send: () => gate.promise,
      });
      worker.start();
      await vi.advanceTimersByTimeAsync(0);

      let destroyed = false;
      const destroying = worker.onModuleDestroy().then(() => {
        destroyed = true;
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(destroyed).toBe(false);

      gate.resolve({});
      await destroying;

      expect(remove).toHaveBeenCalledTimes(PUSH_DELIVERY_BATCH_SIZE);
      // 가득 찬 배치였지만 종료 중이라 이어서 잡지 않는다.
      expect(claim).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it(`배치가 ${PUSH_DELIVERY_SHUTDOWN_WAIT_MS}ms 안에 끝나지 않으면 더 기다리지 않고 로그를 남긴다`, async () => {
      const { worker } = setup({
        batches: [[delivery(1)]],
        send: () => new Promise(() => undefined),
      });
      worker.start();
      await vi.advanceTimersByTimeAsync(0);

      let destroyed = false;
      const destroying = worker.onModuleDestroy().then(() => {
        destroyed = true;
      });
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_SHUTDOWN_WAIT_MS - 1);
      expect(destroyed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await destroying;

      expect(logs.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `종료 대기 ${PUSH_DELIVERY_SHUTDOWN_WAIT_MS}ms 안에 발송 배치가 끝나지 않음`,
        ),
      );
    });

    it('종료한 뒤에는 start 해도 다시 돌지 않는다', async () => {
      const { worker, claim } = setup();

      await worker.onModuleDestroy();
      worker.start();
      await vi.advanceTimersByTimeAsync(PUSH_DELIVERY_POLL_INTERVAL_MS * 3);

      expect(claim).not.toHaveBeenCalled();
    });
  });
});
