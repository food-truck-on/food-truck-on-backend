import { randomInt } from 'node:crypto';

/** 공유 슬러그에 쓰는 문자(소문자 + 숫자). 트럭 이름은 한글이라 슬러그에 쓰지 않는다. */
const SHARE_SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const SHARE_SLUG_LENGTH = 10;
/** 프론트 공유 페이지 경로 */
const SHARE_PATH_PREFIX = '/t/';

/** 소문자+숫자 10자 무작위 슬러그. 암호학적 난수(`crypto.randomInt`)를 쓴다. */
export function generateShareSlug(): string {
  let slug = '';
  for (let i = 0; i < SHARE_SLUG_LENGTH; i += 1) {
    slug += SHARE_SLUG_ALPHABET[randomInt(SHARE_SLUG_ALPHABET.length)];
  }
  return slug;
}

/**
 * 공유 URL = 프론트 origin + `/t/` + 슬러그.
 * 프론트 origin 은 `OAUTH_REDIRECT_URI`(프론트 `/login/callback` 주소)에서 얻는다.
 */
export function buildShareUrl(redirectUri: string, shareSlug: string): string {
  const { origin } = new URL(redirectUri);
  return `${origin}${SHARE_PATH_PREFIX}${encodeURIComponent(shareSlug)}`;
}
