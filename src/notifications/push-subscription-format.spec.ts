import { createECDH, randomBytes } from 'node:crypto';
import {
  AUTH_SECRET_BYTES,
  P256DH_BYTES,
  PUSH_ENDPOINT_MAX_LENGTH,
  isAllowedPushEndpoint,
  isBase64UrlOfLength,
  isP256PublicKey,
} from './push-subscription-format.js';

describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:APA91bE-xyz',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABc',
    'https://web.push.apple.com/QGz8vKx',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD',
    'https://a.b.notify.windows.com/w/?token=x',
  ])('%s 는 받는다', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ['http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['다른 포트', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
    ['사용자 정보', 'https://user:pass@fcm.googleapis.com/fcm/send/abc'],
    ['사용자 이름만', 'https://user@fcm.googleapis.com/fcm/send/abc'],
    ['허용 목록 밖 호스트', 'https://example.com/fcm/send/abc'],
    ['허용 호스트의 서브도메인', 'https://evil.fcm.googleapis.com/x'],
    ['허용 호스트를 앞에 붙인 호스트', 'https://fcm.googleapis.com.evil.com/x'],
    ['접미사 우회', 'https://evilnotify.windows.com/w/?token=x'],
    ['접미사 자체', 'https://notify.windows.com/w/?token=x'],
    ['접미사 앞 빈 라벨', 'https://.notify.windows.com/w/'],
    ['끝에 점', 'https://fcm.googleapis.com./fcm/send/abc'],
    ['IPv4 리터럴', 'https://127.0.0.1/fcm/send/abc'],
    ['10진 IPv4', 'https://2130706433/fcm/send/abc'],
    ['IPv6 리터럴', 'https://[::1]/fcm/send/abc'],
    // URL 파서는 특수 스킴에서 역슬래시를 `/` 로 읽어 호스트가 달라진다(evil.com).
    ['역슬래시로 호스트 꾸미기', 'https://evil.com\\@fcm.googleapis.com/x'],
    ['앞 공백', ' https://fcm.googleapis.com/fcm/send/abc'],
    ['중간 공백', 'https://fcm.googleapis.com/fcm/send/a b'],
    ['유니코드 호스트', 'https://fcm.googleapis.cοm/x'],
    ['URL 아님', 'fcm.googleapis.com/fcm/send/abc'],
    ['다른 스킴', 'wss://fcm.googleapis.com/fcm/send/abc'],
    ['빈 문자열', ''],
    // 표준형이 아닌 모양(URL 파서가 바꿔 읽음). 브라우저는 표준형만 보낸다.
    ['슬래시 없는 스킴', 'https:fcm.googleapis.com/fcm/send/abc'],
    ['슬래시 하나', 'https:/fcm.googleapis.com/fcm/send/abc'],
    ['대문자 스킴', 'HTTPS://fcm.googleapis.com/fcm/send/abc'],
    ['대문자 호스트', 'https://FCM.GoogleAPIs.com/fcm/send/abc'],
    ['기본 포트 :443', 'https://fcm.googleapis.com:443/fcm/send/abc'],
    ['빈 사용자 정보(@)', 'https://@fcm.googleapis.com/fcm/send/abc'],
    ['빈 사용자 정보(:@)', 'https://:@fcm.googleapis.com/fcm/send/abc'],
    ['퍼센트 인코딩 호스트', 'https://fcm%2Egoogleapis.com/fcm/send/abc'],
    ['경로 없음(파서가 / 를 붙임)', 'https://fcm.googleapis.com'],
    ['점 경로', 'https://fcm.googleapis.com/fcm/../send/abc'],
  ])('%s 는 거절한다', (_label, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });

  it(`${PUSH_ENDPOINT_MAX_LENGTH}자까지 받고 넘으면 거절한다`, () => {
    const prefix = 'https://fcm.googleapis.com/fcm/send/';
    const atLimit =
      prefix + 'a'.repeat(PUSH_ENDPOINT_MAX_LENGTH - prefix.length);

    expect(atLimit).toHaveLength(PUSH_ENDPOINT_MAX_LENGTH);
    expect(isAllowedPushEndpoint(atLimit)).toBe(true);
    expect(isAllowedPushEndpoint(`${atLimit}a`)).toBe(false);
  });

  it.each([undefined, null, 1, {}, ['https://fcm.googleapis.com/x']])(
    '문자열이 아니면(%s) 거절한다',
    (value) => {
      expect(isAllowedPushEndpoint(value)).toBe(false);
    },
  );
});

describe('isBase64UrlOfLength', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const p256dh = ecdh.getPublicKey().toString('base64url');
  const auth = randomBytes(AUTH_SECRET_BYTES).toString('base64url');

  it('브라우저 키 길이(65·16바이트)를 받는다', () => {
    expect(isBase64UrlOfLength(p256dh, P256DH_BYTES)).toBe(true);
    expect(isBase64UrlOfLength(auth, AUTH_SECRET_BYTES)).toBe(true);
  });

  it.each([
    ['패딩(=)', `${auth}==`],
    ['base64 문자(+)', `+${auth.slice(1)}`],
    ['base64 문자(/)', `/${auth.slice(1)}`],
    ['공백', ` ${auth.slice(1)}`],
    ['한 글자 짧음', auth.slice(0, -1)],
    ['한 글자 김', `${auth}A`],
    ['15바이트', randomBytes(15).toString('base64url')],
    ['17바이트', randomBytes(17).toString('base64url')],
    ['빈 문자열', ''],
  ])('auth 가 %s 면 거절한다', (_label, value) => {
    expect(isBase64UrlOfLength(value, AUTH_SECRET_BYTES)).toBe(false);
  });

  it('p256dh 길이가 64·66바이트면 거절한다', () => {
    expect(
      isBase64UrlOfLength(randomBytes(64).toString('base64url'), P256DH_BYTES),
    ).toBe(false);
    expect(
      isBase64UrlOfLength(randomBytes(66).toString('base64url'), P256DH_BYTES),
    ).toBe(false);
  });

  it.each([undefined, null, 16, {}])(
    '문자열이 아니면(%s) 거절한다',
    (value) => {
      expect(isBase64UrlOfLength(value, AUTH_SECRET_BYTES)).toBe(false);
    },
  );
});

describe('isP256PublicKey', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();

  it('브라우저처럼 만든 P-256 비압축 공개키를 받는다', () => {
    const point = ecdh.getPublicKey();

    expect(point[0]).toBe(0x04);
    expect(isP256PublicKey(point.toString('base64url'))).toBe(true);
  });

  it('첫 바이트가 0x04 가 아니면 거절한다', () => {
    const point = Buffer.from(ecdh.getPublicKey());
    point[0] = 0x05;

    expect(isP256PublicKey(point.toString('base64url'))).toBe(false);
  });

  it('곡선 위의 점이 아니면 거절한다', () => {
    const point = Buffer.from(ecdh.getPublicKey());
    // y 좌표를 바꾸면 곡선 방정식을 만족하지 않는다.
    point[64] ^= 0x01;

    expect(isP256PublicKey(point.toString('base64url'))).toBe(false);
    expect(
      isP256PublicKey(
        Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64)]).toString(
          'base64url',
        ),
      ),
    ).toBe(false);
  });

  it('길이·형식이 틀리면 거절한다', () => {
    const compressed = ecdh.getPublicKey(null, 'compressed');

    expect(isP256PublicKey(compressed.toString('base64url'))).toBe(false);
    expect(isP256PublicKey(`${ecdh.getPublicKey('base64url')}=`)).toBe(false);
    expect(isP256PublicKey(undefined)).toBe(false);
  });
});
