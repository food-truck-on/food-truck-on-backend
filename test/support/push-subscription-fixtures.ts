import { createECDH, randomBytes } from 'node:crypto';

/**
 * 테스트용 브라우저 푸시 구독 값. 실행할 때마다 새로 만든다(실제 브라우저·푸시 서비스와 관계없음).
 * p256dh 는 P-256 공개키(비압축 65바이트), auth 는 16바이트 무작위 값이다.
 */
export function fakePushKeys(): { p256dh: string; auth: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

let endpointSeq = 0;

/** 허용된 푸시 서비스(FCM) 모양의 endpoint. 부를 때마다 다른 값 */
export function fakeEndpoint(
  host = 'fcm.googleapis.com',
  path = '/fcm/send/',
): string {
  endpointSeq += 1;
  return `https://${host}${path}test-${endpointSeq}-${randomBytes(8).toString('hex')}`;
}

/** 브라우저 `PushSubscription.toJSON()` 모양 */
export function fakePushSubscription(endpoint = fakeEndpoint()): {
  endpoint: string;
  expirationTime: null;
  keys: { p256dh: string; auth: string };
} {
  return { endpoint, expirationTime: null, keys: fakePushKeys() };
}
