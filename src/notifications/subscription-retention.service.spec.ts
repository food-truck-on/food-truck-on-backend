import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { MockInstance } from 'vitest';
import type { EnvironmentVariables } from '../config/env.validation.js';
import {
  type PurgeResult,
  SubscriptionPurgeError,
  type SubscriptionRetentionRepository,
} from './subscription-retention.repository.js';
import {
  SUBSCRIPTION_RETENTION_INTERVAL_MS,
  SubscriptionRetentionService,
} from './subscription-retention.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(days = 90) {
  const purgeStaleSubscriptions = vi.fn<(days: number) => Promise<PurgeResult>>(
    () => Promise.resolve({ nearbyDeleted: 2, pushDeleted: 1 }),
  );
  const repository = {
    purgeStaleSubscriptions,
  } as unknown as SubscriptionRetentionRepository;
  const config = {
    get: (key: string) =>
      key === 'NEARBY_SUBSCRIPTION_RETENTION_DAYS' ? days : undefined,
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const service = new SubscriptionRetentionService(repository, config);
  return { service, purgeStaleSubscriptions };
}

describe('SubscriptionRetentionService', () => {
  let log: MockInstance;
  let warn: MockInstance;
  let error: MockInstance;

  beforeEach(() => {
    vi.useFakeTimers();
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('주기는 24시간이다', () => {
    expect(SUBSCRIPTION_RETENTION_INTERVAL_MS).toBe(DAY_MS);
  });

  it('만들기만 하면 아무것도 부르지 않는다(타이머 없음)', async () => {
    const { purgeStaleSubscriptions } = setup();

    await vi.advanceTimersByTimeAsync(3 * DAY_MS);

    expect(purgeStaleSubscriptions).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('start 하면 바로 한 번, 그 뒤 24시간마다 보관 일수로 정리하고 지운 수를 로그로 남긴다', async () => {
    const { service, purgeStaleSubscriptions } = setup(30);

    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(1);
    expect(purgeStaleSubscriptions).toHaveBeenLastCalledWith(30);
    expect(log).toHaveBeenCalledWith(
      '오래된 구독 정리(보관 30일): 주변 구독 2개, 브라우저 구독 1개 삭제',
    );

    await vi.advanceTimersByTimeAsync(DAY_MS - 1);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(3);

    service.onModuleDestroy();
  });

  it('start 를 두 번 불러도 타이머는 하나다', async () => {
    const { service, purgeStaleSubscriptions } = setup();

    service.start();
    service.start();
    await vi.advanceTimersByTimeAsync(DAY_MS);

    expect(vi.getTimerCount()).toBe(1);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('타이머는 unref 라 프로세스 종료를 막지 않는다', () => {
    const unref = vi.fn();
    const setIntervalSpy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as ReturnType<typeof setInterval>);
    const clearIntervalSpy = vi
      .spyOn(globalThis, 'clearInterval')
      .mockImplementation(() => undefined);
    const { service } = setup();

    service.start();
    service.onModuleDestroy();

    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      SUBSCRIPTION_RETENTION_INTERVAL_MS,
    );
    expect(unref).toHaveBeenCalledTimes(1);
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
  });

  it('onModuleDestroy 뒤에는 더 돌지 않는다(시작 전에 불러도 괜찮다)', async () => {
    const { service, purgeStaleSubscriptions } = setup();
    service.onModuleDestroy();

    service.start();
    await vi.advanceTimersByTimeAsync(0);
    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);

    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('이전 실행이 끝나지 않았으면 이번 실행을 건너뛴다', async () => {
    const { service, purgeStaleSubscriptions } = setup();
    const slow = deferred<PurgeResult>();
    purgeStaleSubscriptions.mockReturnValueOnce(slow.promise);

    service.start();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    await service.runOnce();

    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      '이전 구독 정리가 아직 끝나지 않아 이번 실행을 건너뜀',
    );

    slow.resolve({ nearbyDeleted: 0, pushDeleted: 0 });
    await vi.advanceTimersByTimeAsync(0);
    // 끝난 뒤에는 다시 돈다.
    await service.runOnce();
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('저장소 오류는 로그만 남기고 던지지 않으며, 다음 주기에 다시 시도한다', async () => {
    const { service, purgeStaleSubscriptions } = setup();
    purgeStaleSubscriptions.mockRejectedValueOnce(new SubscriptionPurgeError());

    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith(
      '오래된 구독 정리 실패(다음 주기에 다시 시도)',
    );

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(purgeStaleSubscriptions).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('그 밖의 예외는 메시지를 남기되 주소처럼 보이는 값은 가린다', async () => {
    const { service, purgeStaleSubscriptions } = setup();
    purgeStaleSubscriptions.mockRejectedValueOnce(
      new TypeError('fetch failed https://example.supabase.co/rest/v1/rpc'),
    );

    await expect(service.runOnce()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      '오래된 구독 정리 실패(다음 주기에 다시 시도): fetch failed [url]',
    );
  });
});
