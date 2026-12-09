import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { FOOD_TRUCK_NOT_FOUND_MESSAGE } from '../food-trucks/food-truck-ownership.service.js';
import type { NotificationsRepository } from './notifications.repository.js';
import {
  NotificationsService,
  TRUCK_SUBSCRIPTION_LIMIT,
  TRUCK_SUBSCRIPTION_LIMIT_MESSAGE,
} from './notifications.service.js';

const SUBSCRIPTION = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  p256dh: 'p256dh-value',
  auth: 'auth-value',
};

function setup(
  overrides: Partial<Record<keyof NotificationsRepository, unknown>> = {},
) {
  const repo = {
    foodTruckExists: vi.fn(async () => true),
    upsertPushSubscription: vi.fn(async () => 7),
    findPushSubscriptionId: vi.fn(async () => 7),
    hasTruckSubscription: vi.fn(async () => false),
    countTruckSubscriptions: vi.fn(async () => 0),
    addTruckSubscription: vi.fn(async () => undefined),
    deleteTruckSubscription: vi.fn(async () => undefined),
    upsertNearbySubscription: vi.fn(async () => undefined),
    deleteNearbySubscription: vi.fn(async () => undefined),
    ...overrides,
  };
  const getConfig = vi.fn(() => 'public-key');
  const config = {
    get: getConfig,
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const service = new NotificationsService(
    repo as unknown as NotificationsRepository,
    config,
  );
  return { repo, getConfig, service };
}

describe('NotificationsService', () => {
  it('getVapidPublicKey 는 설정의 VAPID_PUBLIC_KEY 를 돌려준다', () => {
    const { service, getConfig } = setup();

    expect(service.getVapidPublicKey()).toBe('public-key');
    expect(getConfig).toHaveBeenCalledWith('VAPID_PUBLIC_KEY', {
      infer: true,
    });
  });

  describe('subscribeTruck', () => {
    it('새 트럭이면 구독을 upsert 하고 트럭 구독을 넣는다', async () => {
      const { service, repo } = setup();

      await service.subscribeTruck(3, SUBSCRIPTION);

      expect(repo.foodTruckExists).toHaveBeenCalledWith(3);
      expect(repo.upsertPushSubscription).toHaveBeenCalledWith(SUBSCRIPTION);
      expect(repo.hasTruckSubscription).toHaveBeenCalledWith(7, 3);
      expect(repo.countTruckSubscriptions).toHaveBeenCalledWith(7);
      expect(repo.addTruckSubscription).toHaveBeenCalledWith(7, 3);
    });

    it('트럭이 없으면 아무것도 저장하지 않고 404', async () => {
      const { service, repo } = setup({
        foodTruckExists: vi.fn(async () => false),
      });

      const promise = service.subscribeTruck(3, SUBSCRIPTION);

      await expect(promise).rejects.toThrow(NotFoundException);
      await expect(promise).rejects.toThrow(FOOD_TRUCK_NOT_FOUND_MESSAGE);
      expect(repo.upsertPushSubscription).not.toHaveBeenCalled();
      expect(repo.addTruckSubscription).not.toHaveBeenCalled();
    });

    it('이미 구독한 트럭이면 키만 갱신하고 그대로 둔다(멱등, 상한 계산 안 함)', async () => {
      const { service, repo } = setup({
        hasTruckSubscription: vi.fn(async () => true),
        countTruckSubscriptions: vi.fn(async () => TRUCK_SUBSCRIPTION_LIMIT),
      });

      await service.subscribeTruck(3, SUBSCRIPTION);

      expect(repo.upsertPushSubscription).toHaveBeenCalledWith(SUBSCRIPTION);
      expect(repo.countTruckSubscriptions).not.toHaveBeenCalled();
      expect(repo.addTruckSubscription).not.toHaveBeenCalled();
    });

    it(`이미 ${TRUCK_SUBSCRIPTION_LIMIT - 1}개면 하나 더 받는다`, async () => {
      const { service, repo } = setup({
        countTruckSubscriptions: vi.fn(
          async () => TRUCK_SUBSCRIPTION_LIMIT - 1,
        ),
      });

      await service.subscribeTruck(3, SUBSCRIPTION);

      expect(repo.addTruckSubscription).toHaveBeenCalledWith(7, 3);
    });

    it(`새 트럭인데 이미 ${TRUCK_SUBSCRIPTION_LIMIT}개면 409`, async () => {
      const { service, repo } = setup({
        countTruckSubscriptions: vi.fn(async () => TRUCK_SUBSCRIPTION_LIMIT),
      });

      const promise = service.subscribeTruck(3, SUBSCRIPTION);

      await expect(promise).rejects.toThrow(ConflictException);
      await expect(promise).rejects.toThrow(TRUCK_SUBSCRIPTION_LIMIT_MESSAGE);
      expect(repo.addTruckSubscription).not.toHaveBeenCalled();
    });

    it('저장소 오류는 그대로 올린다', async () => {
      const failure = new Error('db');
      const { service } = setup({
        upsertPushSubscription: vi.fn(async () => {
          throw failure;
        }),
      });

      await expect(service.subscribeTruck(3, SUBSCRIPTION)).rejects.toBe(
        failure,
      );
    });
  });

  describe('unsubscribeTruck', () => {
    it('endpoint 의 구독에서 그 트럭만 지운다', async () => {
      const { service, repo } = setup();

      await service.unsubscribeTruck(3, SUBSCRIPTION.endpoint);

      expect(repo.findPushSubscriptionId).toHaveBeenCalledWith(
        SUBSCRIPTION.endpoint,
      );
      expect(repo.deleteTruckSubscription).toHaveBeenCalledWith(7, 3);
      expect(repo.deleteNearbySubscription).not.toHaveBeenCalled();
    });

    it('구독이 없으면 아무것도 하지 않는다(오류 없음)', async () => {
      const { service, repo } = setup({
        findPushSubscriptionId: vi.fn(async () => null),
      });

      await expect(
        service.unsubscribeTruck(3, SUBSCRIPTION.endpoint),
      ).resolves.toBeUndefined();
      expect(repo.deleteTruckSubscription).not.toHaveBeenCalled();
    });
  });

  describe('subscribeNearby', () => {
    it('구독을 upsert 하고 영역을 넣거나 교체한다', async () => {
      const { service, repo } = setup();
      const area = { latitude: 37.5, longitude: 127.1, radiusM: 1500 };

      await service.subscribeNearby(SUBSCRIPTION, area);

      expect(repo.upsertPushSubscription).toHaveBeenCalledWith(SUBSCRIPTION);
      expect(repo.upsertNearbySubscription).toHaveBeenCalledWith(7, area);
    });
  });

  describe('unsubscribeNearby', () => {
    it('endpoint 의 주변 구독을 지운다', async () => {
      const { service, repo } = setup();

      await service.unsubscribeNearby(SUBSCRIPTION.endpoint);

      expect(repo.deleteNearbySubscription).toHaveBeenCalledWith(7);
      expect(repo.deleteTruckSubscription).not.toHaveBeenCalled();
    });

    it('구독이 없으면 아무것도 하지 않는다', async () => {
      const { service, repo } = setup({
        findPushSubscriptionId: vi.fn(async () => null),
      });

      await service.unsubscribeNearby(SUBSCRIPTION.endpoint);

      expect(repo.deleteNearbySubscription).not.toHaveBeenCalled();
    });
  });
});
