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

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 날짜 문자열(`YYYY-MM-DD`)에 `days` 일을 더한 날짜를 돌려준다(음수면 뺀다).
 * 시각·시간대가 끼지 않도록 UTC 자정 기준 Date 산술로 계산한다(월·연 경계, 윤년 처리).
 * 형식이 틀렸거나 없는 날짜(예: `2026-02-30`)면 Error.
 */
export function addDays(date: string, days: number): string {
  const match = DATE_PATTERN.exec(date);
  if (!match) {
    throw new Error(`날짜 형식이 아닙니다: ${date}`);
  }
  const [, year, month, day] = match.map(Number);
  const base = new Date(Date.UTC(year, month - 1, day));
  if (
    base.getUTCFullYear() !== year ||
    base.getUTCMonth() !== month - 1 ||
    base.getUTCDate() !== day
  ) {
    throw new Error(`없는 날짜입니다: ${date}`);
  }
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}
