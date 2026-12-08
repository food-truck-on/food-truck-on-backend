/** 한국 표준시(KST) 시간대 이름 */
export const KST_TIME_ZONE = 'Asia/Seoul';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: KST_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * `now` 시각의 KST 날짜를 `YYYY-MM-DD` 로 돌려준다.
 * 서버 시간대와 상관없이 항상 Asia/Seoul 기준이다(UTC 15:00 = KST 다음 날 00:00).
 */
export function todayKst(now: Date = new Date()): string {
  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
