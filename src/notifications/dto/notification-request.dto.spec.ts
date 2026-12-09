import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { createECDH, randomBytes } from 'node:crypto';
import { SubscribeNearbyRequestDto } from './subscribe-nearby-request.dto.js';
import { SubscribeTruckRequestDto } from './subscribe-truck-request.dto.js';
import { UnsubscribeRequestDto } from './unsubscribe-request.dto.js';

/** 허용된 푸시 서비스(FCM) 모양의 endpoint. 부를 때마다 다른 값 */
function fakeEndpoint(): string {
  return `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`;
}

/** 브라우저 `PushSubscription.toJSON()` 모양(키는 실행할 때마다 새로 만든다) */
function fakePushSubscription() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: fakeEndpoint(),
    expirationTime: null,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}

/** 전역 파이프(app.setup.ts)와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, transform: true });

function run<T>(metatype: new () => T, body: unknown): Promise<T> {
  return pipe.transform(body, { type: 'body', metatype }) as Promise<T>;
}

/** 400 이면 메시지를 돌려준다(통과하면 실패) */
async function messageOf<T>(
  metatype: new () => T,
  body: unknown,
): Promise<string> {
  try {
    await run(metatype, body);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
      message: string[];
    };
    return response.message.join(', ');
  }
  throw new Error('400 이 아님');
}

describe('SubscribeTruckRequestDto', () => {
  it('PushSubscription.toJSON() 모양을 받고 모르는 필드(expirationTime 등)는 버린다', async () => {
    const subscription = fakePushSubscription();

    const dto = await run(SubscribeTruckRequestDto, {
      subscription: { ...subscription, extra: 'x' },
      other: 1,
    });

    expect(dto).toEqual({
      subscription: {
        endpoint: subscription.endpoint,
        keys: subscription.keys,
      },
    });
  });

  it.each([
    ['subscription 없음', {}],
    ['subscription 이 문자열', { subscription: 'x' }],
    ['subscription 이 배열', { subscription: [fakePushSubscription()] }],
    ['subscription 이 null', { subscription: null }],
  ])('%s 이면 400', async (_label, body) => {
    expect(await messageOf(SubscribeTruckRequestDto, body)).toContain(
      'subscription',
    );
  });

  it('endpoint 가 허용 목록 밖이면 400 이고 메시지에 값을 넣지 않는다', async () => {
    const endpoint = 'https://attacker.example/steal?token=secret-value';
    const message = await messageOf(SubscribeTruckRequestDto, {
      subscription: { ...fakePushSubscription(), endpoint },
    });

    expect(message).toContain('subscription.endpoint');
    expect(message).not.toContain('attacker');
    expect(message).not.toContain('secret-value');
  });

  it('keys 가 없으면 400', async () => {
    const { endpoint } = fakePushSubscription();

    expect(
      await messageOf(SubscribeTruckRequestDto, { subscription: { endpoint } }),
    ).toContain('subscription.keys');
  });

  it('p256dh·auth 길이가 틀리면 400 이고 메시지에 값을 넣지 않는다', async () => {
    const subscription = fakePushSubscription();
    const p256dh = subscription.keys.p256dh.slice(0, -2);
    const auth = `${subscription.keys.auth}AA`;

    const message = await messageOf(SubscribeTruckRequestDto, {
      subscription: { ...subscription, keys: { p256dh, auth } },
    });

    expect(message).toContain('subscription.keys.p256dh');
    expect(message).toContain('subscription.keys.auth');
    expect(message).not.toContain(p256dh);
    expect(message).not.toContain(auth);
  });
});

describe('SubscribeTruckRequestDto p256dh 곡선 검사', () => {
  it('곡선 위의 점이 아니거나 0x04 로 시작하지 않으면 400', async () => {
    const subscription = fakePushSubscription();
    const point = Buffer.from(subscription.keys.p256dh, 'base64url');
    const offCurve = Buffer.from(point);
    offCurve[64] ^= 0x01;
    const wrongPrefix = Buffer.from(point);
    wrongPrefix[0] = 0x05;

    for (const bad of [offCurve, wrongPrefix]) {
      const message = await messageOf(SubscribeTruckRequestDto, {
        subscription: {
          ...subscription,
          keys: { ...subscription.keys, p256dh: bad.toString('base64url') },
        },
      });
      expect(message).toContain('subscription.keys.p256dh');
    }
  });

  it('픽스처의 p256dh 는 0x04 로 시작하는 65바이트 점이다', () => {
    const point = Buffer.from(fakePushSubscription().keys.p256dh, 'base64url');

    expect(point).toHaveLength(65);
    expect(point[0]).toBe(0x04);
  });
});

describe('SubscribeNearbyRequestDto', () => {
  const valid = () => ({
    subscription: fakePushSubscription(),
    lat: 37.5,
    lng: 127.0012345,
    radius: 1500,
  });

  it('JSON 숫자 lat·lng·radius 를 받는다', async () => {
    const body = valid();

    const dto = await run(SubscribeNearbyRequestDto, body);

    expect(dto).toBeInstanceOf(SubscribeNearbyRequestDto);
    expect(dto.lat).toBe(37.5);
    expect(dto.lng).toBe(127.0012345);
    expect(dto.radius).toBe(1500);
    expect(dto.subscription.endpoint).toBe(body.subscription.endpoint);
  });

  it('radius 를 생략하면 1000', async () => {
    const { radius: _radius, ...body } = valid();

    expect((await run(SubscribeNearbyRequestDto, body)).radius).toBe(1000);
  });

  it.each([
    ['lat', -90],
    ['lat', 90],
    ['lng', -180],
    ['lng', 180],
    ['radius', 100],
    ['radius', 5000],
  ])('경계값 %s=%s 는 통과한다', async (key, value) => {
    await expect(
      run(SubscribeNearbyRequestDto, { ...valid(), [key]: value }),
    ).resolves.toBeInstanceOf(SubscribeNearbyRequestDto);
  });

  it.each([
    ['lat', '37.5', 'lat 은 숫자여야 합니다.'],
    ['lat', -90.0001, 'lat 은 -90 이상이어야 합니다.'],
    ['lat', 90.0001, 'lat 은 90 이하여야 합니다.'],
    ['lat', null, 'lat 은 숫자여야 합니다.'],
    ['lat', undefined, 'lat 은 숫자여야 합니다.'],
    ['lng', '127', 'lng 는 숫자여야 합니다.'],
    ['lng', -180.5, 'lng 는 -180 이상이어야 합니다.'],
    ['lng', 180.5, 'lng 는 180 이하여야 합니다.'],
    ['lng', true, 'lng 는 숫자여야 합니다.'],
    ['radius', 1000.5, 'radius 는 정수여야 합니다.'],
    ['radius', '1000', 'radius 는 정수여야 합니다.'],
    ['radius', 99, 'radius 는 100 이상이어야 합니다.'],
    ['radius', 5001, 'radius 는 5000 이하여야 합니다.'],
    ['radius', null, 'radius 는 정수여야 합니다.'],
  ])('%s=%s 면 400 (%s)', async (key, value, expected) => {
    const body: Record<string, unknown> = { ...valid(), [key]: value };
    if (value === undefined) {
      delete body[key];
    }

    expect(await messageOf(SubscribeNearbyRequestDto, body)).toContain(
      expected,
    );
  });

  it('subscription 이 없으면 400', async () => {
    const { subscription: _subscription, ...body } = valid();

    expect(await messageOf(SubscribeNearbyRequestDto, body)).toContain(
      'subscription',
    );
  });
});

describe('UnsubscribeRequestDto', () => {
  it('허용된 endpoint 를 받는다', async () => {
    const endpoint = fakeEndpoint();

    expect(await run(UnsubscribeRequestDto, { endpoint, x: 1 })).toEqual({
      endpoint,
    });
  });

  it.each([
    ['없음', {}],
    ['허용 목록 밖', { endpoint: 'https://example.com/x' }],
    ['http', { endpoint: 'http://fcm.googleapis.com/fcm/send/x' }],
    ['숫자', { endpoint: 1 }],
  ])('endpoint %s 이면 400', async (_label, body) => {
    expect(await messageOf(UnsubscribeRequestDto, body)).toContain('endpoint');
  });
});
