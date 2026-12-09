import { toHourMinute } from './time-of-day.js';

describe('toHourMinute', () => {
  it.each<[string | null, string | null]>([
    ['11:00:00', '11:00'],
    ['00:05:00', '00:05'],
    ['23:59:59', '23:59'],
    ['09:30', '09:30'],
    [null, null],
  ])('%s → %s', (input, expected) => {
    expect(toHourMinute(input)).toBe(expected);
  });
});
