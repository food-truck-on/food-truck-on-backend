import { addDays, todayKst } from './kst.js';

describe('todayKst', () => {
  it('UTC 14:59 는 KST 같은 날 23:59 다', () => {
    expect(todayKst(new Date('2026-12-08T14:59:59.999Z'))).toBe('2026-12-08');
  });

  it('UTC 15:00 는 KST 다음 날 00:00 이다', () => {
    expect(todayKst(new Date('2026-12-08T15:00:00.000Z'))).toBe('2026-12-09');
  });

  it('연말 경계: UTC 12/31 15:00 은 KST 다음 해 1월 1일', () => {
    expect(todayKst(new Date('2026-12-31T14:59:59.000Z'))).toBe('2026-12-31');
    expect(todayKst(new Date('2026-12-31T15:00:00.000Z'))).toBe('2027-01-01');
  });

  it('월·일은 두 자리로 채운다', () => {
    expect(todayKst(new Date('2027-03-04T00:00:00.000Z'))).toBe('2027-03-04');
  });

  it('인자가 없으면 현재 시각을 쓴다', () => {
    expect(todayKst()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('addDays', () => {
  it('하루 전·후를 계산한다', () => {
    expect(addDays('2026-12-09', -1)).toBe('2026-12-08');
    expect(addDays('2026-12-09', 1)).toBe('2026-12-10');
    expect(addDays('2026-12-09', 0)).toBe('2026-12-09');
  });

  it('월 경계: 3월 1일의 하루 전은 2월 말일이다(윤년 포함)', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-05-01', -1)).toBe('2026-04-30');
  });

  it('연 경계: 1월 1일의 하루 전은 지난해 12월 31일이다', () => {
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it.each([
    '2026-1-01',
    '2026/12/09',
    '',
    '2026-12-09T00:00',
    '2026-02-30',
    '2026-13-01',
  ])('형식이 틀렸거나 없는 날짜(%j)면 Error', (value) => {
    expect(() => addDays(value, -1)).toThrow(Error);
  });
});
