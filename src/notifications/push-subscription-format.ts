import { createECDH } from 'node:crypto';

/**
 * 브라우저 PushSubscription 값 검사.
 *
 * 서버는 오픈 알림을 보낼 때(OpenNotificationService) `endpoint` 로 HTTP 요청을 보낸다. 손님이 아무 주소나 넣으면
 * 서버가 내부망·임의 호스트로 요청하게 되므로(SSRF) 알려진 푸시 서비스 주소만 받는다.
 */

/** endpoint 최대 길이. 실제 푸시 서비스 주소는 수백 자 이내다. */
export const PUSH_ENDPOINT_MAX_LENGTH = 1000;

/** 정확히 같아야 하는 푸시 서비스 호스트 (Chrome·Edge(FCM), Firefox, Safari) */
export const PUSH_SERVICE_HOSTS: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
];

/**
 * 서브도메인만 허용하는 푸시 서비스 접미사 (Windows WNS, 예: `wns2-par02p.notify.windows.com`).
 * 점(`.`)부터 비교하므로 `evilnotify.windows.com` 은 통과하지 못한다.
 */
export const PUSH_SERVICE_HOST_SUFFIXES: readonly string[] = [
  '.notify.windows.com',
];

/** 브라우저 공개키(P-256 비압축 점)와 인증 비밀의 디코드 길이 */
export const P256DH_BYTES = 65;
export const AUTH_SECRET_BYTES = 16;

/**
 * 출력 가능한 ASCII(공백 제외)이고 역슬래시가 없는 문자열.
 * URL 파서가 지우거나 바꾸는 공백·제어 문자, `\`(특수 스킴에서 `/` 로 해석), 유니코드 호스트를 미리 막아
 * 저장하는 원문과 실제로 요청할 주소가 어긋나지 않게 한다.
 */
const ENDPOINT_CHARACTERS = /^[\x21-\x5b\x5d-\x7e]+$/;

/** 서브도메인 부분: 점으로 나뉜 라벨, 라벨은 영소문자·숫자·하이픈(앞뒤는 하이픈 아님) */
const SUBDOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function isAllowedHost(hostname: string): boolean {
  if (PUSH_SERVICE_HOSTS.includes(hostname)) {
    return true;
  }
  return PUSH_SERVICE_HOST_SUFFIXES.some(
    (suffix) =>
      hostname.endsWith(suffix) &&
      SUBDOMAIN_PATTERN.test(hostname.slice(0, -suffix.length)),
  );
}

/**
 * 푸시 endpoint 로 받을 수 있는지.
 * - 문자열, 1~`PUSH_ENDPOINT_MAX_LENGTH` 자, 출력 가능한 ASCII(공백·`\` 없음)
 * - URL 로 파싱되고 `https:`, 포트 없음, 사용자 정보(`user:pass@`) 없음
 * - 호스트가 `PUSH_SERVICE_HOSTS` 와 정확히 같거나 `PUSH_SERVICE_HOST_SUFFIXES` 의 서브도메인.
 *   IP 주소·끝의 점(`.`)은 목록에 없어 거절한다.
 * - 표준형만 받는다: URL 파서가 정규화한 `href` 가 받은 문자열과 정확히 같아야 한다.
 *   브라우저는 표준형만 보내므로, 대문자 스킴·호스트, `:443`, `https:host`(슬래시 없음), 빈 사용자 정보(`https://@`),
 *   퍼센트 인코딩 호스트(`fcm%2Egoogleapis.com`)처럼 파서가 바꿔 읽는 모양은 모두 거절한다.
 *   그래서 저장하는 원문과 실제로 요청할 주소가 항상 같다.
 */
export function isAllowedPushEndpoint(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > PUSH_ENDPOINT_MAX_LENGTH ||
    !ENDPOINT_CHARACTERS.test(value)
  ) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    isAllowedHost(url.hostname) &&
    url.href === value
  );
}

/** base64url(패딩 없음) 문자열이고 디코드하면 정확히 `bytes` 바이트인지 */
export function isBase64UrlOfLength(value: unknown, bytes: number): boolean {
  if (typeof value !== 'string' || !BASE64URL_PATTERN.test(value)) {
    return false;
  }
  // 패딩 없는 base64url 은 n 바이트가 ceil(4n/3) 자다. 길이를 먼저 맞춰 큰 입력을 디코드하지 않는다.
  if (value.length !== Math.ceil((bytes * 4) / 3)) {
    return false;
  }
  return Buffer.from(value, 'base64url').length === bytes;
}

/** 공개키가 곡선 위의 점인지 확인할 때 쓰는 임시 키 쌍(공유 비밀은 버린다) */
const curveCheck = createECDH('prime256v1');
curveCheck.generateKeys();

/** P-256 비압축 점의 첫 바이트 */
const UNCOMPRESSED_POINT_PREFIX = 0x04;

/**
 * 브라우저 공개키(p256dh)인지: base64url 65바이트, 첫 바이트 0x04(비압축 점), P-256 곡선 위의 점.
 * 곡선 위의 점이 아니면 `computeSecret` 이 예외를 던진다(나중에 암호화할 수 없는 키를 미리 거절한다).
 */
export function isP256PublicKey(value: unknown): boolean {
  if (!isBase64UrlOfLength(value, P256DH_BYTES)) {
    return false;
  }
  const point = Buffer.from(value as string, 'base64url');
  if (point[0] !== UNCOMPRESSED_POINT_PREFIX) {
    return false;
  }
  try {
    curveCheck.computeSecret(point);
    return true;
  } catch {
    return false;
  }
}
