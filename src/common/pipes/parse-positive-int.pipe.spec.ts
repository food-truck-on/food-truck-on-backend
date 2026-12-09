import { BadRequestException } from '@nestjs/common';
import { ParsePositiveIntPipe } from './parse-positive-int.pipe.js';

function transformError(pipe: ParsePositiveIntPipe, value: unknown): unknown {
  try {
    pipe.transform(value);
    return undefined;
  } catch (e) {
    return e;
  }
}

describe('ParsePositiveIntPipe', () => {
  const pipe = new ParsePositiveIntPipe('foodTruckId');

  it.each<[string, unknown, number]>([
    ['문자열 1', '1', 1],
    ['문자열 42', '42', 42],
    ['문자열 안전 정수 상한', '9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('%s 는 %s → %i', (_label, value, expected) => {
    expect(pipe.transform(value)).toBe(expected);
  });

  it.each<[string, unknown]>([
    ['문자', 'abc'],
    ['문자열 0', '0'],
    ['문자열 음수', '-1'],
    ['문자열 소수', '1.5'],
    ['앞에 0', '01'],
    ['지수 표기', '1e3'],
    ['공백 포함', ' 1'],
    ['빈 문자열', ''],
    ['문자열 안전 정수 초과', '9007199254740992'],
    ['+ 부호', '+1'],
    ['소수점 0', '1.0'],
    ['뒤 공백', '1 '],
    // 원문 문자열만 받는다(숫자로 바뀐 값은 받지 않는다)
    ['숫자 7', 7],
    ['NaN', Number.NaN],
    ['undefined', undefined],
    ['null', null],
  ])('%s 이면 400 BadRequestException', (_label, value) => {
    const error = transformError(pipe, value);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toContain('foodTruckId');
  });
});
