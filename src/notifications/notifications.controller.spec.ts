import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { NotificationsController } from './notifications.controller.js';
import type { NotificationsService } from './notifications.service.js';

function handler(name: keyof NotificationsController): object {
  return Object.getOwnPropertyDescriptor(
    NotificationsController.prototype,
    name,
  )?.value as object;
}

const SUBSCRIPTION = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
};

describe('NotificationsController', () => {
  it('컨트롤러에는 요청 수 제한 가드(ThrottlerGuard)만 걸린다(인증 가드 없음)', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, NotificationsController),
    ).toEqual([ThrottlerGuard]);
  });

  it.each([
    [
      'getVapidPublicKey',
      RequestMethod.GET,
      'customer/notifications/vapid-public-key',
      HttpStatus.OK,
    ],
    [
      'subscribeTruck',
      RequestMethod.POST,
      'customer/food-trucks/:foodTruckId/subscribe',
      HttpStatus.NO_CONTENT,
    ],
    [
      'unsubscribeTruck',
      RequestMethod.DELETE,
      'customer/food-trucks/:foodTruckId/subscribe',
      HttpStatus.NO_CONTENT,
    ],
    [
      'subscribeNearby',
      RequestMethod.POST,
      'customer/notifications/nearby',
      HttpStatus.NO_CONTENT,
    ],
    [
      'unsubscribeNearby',
      RequestMethod.DELETE,
      'customer/notifications/nearby',
      HttpStatus.NO_CONTENT,
    ],
  ] as const)(
    '%s 는 %s %s, %s, 메서드 가드 없음',
    (name, method, path, status) => {
      const target = handler(name);

      expect(Reflect.getMetadata(METHOD_METADATA, target)).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, target)).toBe(path);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, target)).toBe(status);
      expect(Reflect.getMetadata(GUARDS_METADATA, target)).toBeUndefined();
    },
  );

  it('getVapidPublicKey 는 { public_key } 만 답한다', () => {
    const controller = new NotificationsController({
      getVapidPublicKey: () => 'public-key',
    } as unknown as NotificationsService);

    expect(controller.getVapidPublicKey()).toEqual({
      public_key: 'public-key',
    });
  });

  it('subscribeTruck 은 keys 를 펼쳐 서비스에 넘기고 본문 없이 끝난다', async () => {
    const subscribeTruck = vi.fn(async () => undefined);
    const controller = new NotificationsController({
      subscribeTruck,
    } as unknown as NotificationsService);

    await expect(
      controller.subscribeTruck(3, { subscription: SUBSCRIPTION }),
    ).resolves.toBeUndefined();
    expect(subscribeTruck).toHaveBeenCalledWith(3, {
      endpoint: SUBSCRIPTION.endpoint,
      p256dh: 'p256dh-value',
      auth: 'auth-value',
    });
  });

  it('unsubscribeTruck 은 트럭 id 와 endpoint 를 넘긴다', async () => {
    const unsubscribeTruck = vi.fn(async () => undefined);
    const controller = new NotificationsController({
      unsubscribeTruck,
    } as unknown as NotificationsService);

    await controller.unsubscribeTruck(3, { endpoint: SUBSCRIPTION.endpoint });

    expect(unsubscribeTruck).toHaveBeenCalledWith(3, SUBSCRIPTION.endpoint);
  });

  it('subscribeNearby 는 lat·lng·radius 를 영역으로 넘긴다', async () => {
    const subscribeNearby = vi.fn(async () => undefined);
    const controller = new NotificationsController({
      subscribeNearby,
    } as unknown as NotificationsService);

    await controller.subscribeNearby({
      subscription: SUBSCRIPTION,
      lat: 37.5,
      lng: 127.1,
      radius: 1500,
    });

    expect(subscribeNearby).toHaveBeenCalledWith(
      {
        endpoint: SUBSCRIPTION.endpoint,
        p256dh: 'p256dh-value',
        auth: 'auth-value',
      },
      { latitude: 37.5, longitude: 127.1, radiusM: 1500 },
    );
  });

  it('unsubscribeNearby 는 endpoint 를 넘긴다', async () => {
    const unsubscribeNearby = vi.fn(async () => undefined);
    const controller = new NotificationsController({
      unsubscribeNearby,
    } as unknown as NotificationsService);

    await controller.unsubscribeNearby({ endpoint: SUBSCRIPTION.endpoint });

    expect(unsubscribeNearby).toHaveBeenCalledWith(SUBSCRIPTION.endpoint);
  });
});
