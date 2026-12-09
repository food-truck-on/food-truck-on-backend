import { Test } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import type { PurgeResult } from '../src/notifications/subscription-retention.repository.js';
import { SubscriptionRetentionRepository } from '../src/notifications/subscription-retention.repository.js';
import {
  SUBSCRIPTION_RETENTION_INTERVAL_MS,
  SubscriptionRetentionService,
} from '../src/notifications/subscription-retention.service.js';

// 오래된 구독 정리 작업의 앱 연결 확인.
// - 앱을 띄우기만 하면(모든 e2e 처럼) 정리가 돌지 않는다 → 다른 e2e 가 실제 Supabase 를 부르지 않는다.
// - main.ts 처럼 start() 를 부르면 보관 일수(기본 90)로 정리하고, 앱을 닫으면 타이머가 해제된다.
// 저장소는 가짜로 바꿔 실제 Supabase 에 접속하지 않는다.
describe('오래된 구독 정리 (e2e)', () => {
  let app: INestApplication;
  let closed: boolean;
  const purgeStaleSubscriptions = vi.fn<(days: number) => Promise<PurgeResult>>(
    () => Promise.resolve({ nearbyDeleted: 0, pushDeleted: 0 }),
  );

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    purgeStaleSubscriptions.mockClear();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SubscriptionRetentionRepository)
      .useValue({ purgeStaleSubscriptions })
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    closed = false;
  });

  afterEach(async () => {
    if (!closed) {
      await app.close();
    }
    vi.restoreAllMocks();
  });

  it('앱을 띄우기만 하면 정리를 부르지 않는다', async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(purgeStaleSubscriptions).not.toHaveBeenCalled();
  });

  it('start() 하면 기본 보관 일수 90 으로 바로 한 번 정리하고, 앱을 닫으면 주기 타이머가 해제된다', async () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    app.get(SubscriptionRetentionService).start();
    await vi.waitFor(() =>
      expect(purgeStaleSubscriptions).toHaveBeenCalledWith(90),
    );
    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      SUBSCRIPTION_RETENTION_INTERVAL_MS,
    );
    const index = setIntervalSpy.mock.calls.findIndex(
      ([, ms]) => ms === SUBSCRIPTION_RETENTION_INTERVAL_MS,
    );
    const timer = setIntervalSpy.mock.results[index]?.value as unknown;
    expect(timer).toBeDefined();

    await app.close();
    closed = true;

    expect(clearIntervalSpy).toHaveBeenCalledWith(timer);
  });
});
