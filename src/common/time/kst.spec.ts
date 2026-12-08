import { todayKst } from './kst.js';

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
