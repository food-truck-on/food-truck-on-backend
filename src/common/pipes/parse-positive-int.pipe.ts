import { BadRequestException, type PipeTransform } from '@nestjs/common';

/** 0 으로 시작하지 않는 10진 숫자만 */
const POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/;

/**
 * 경로 파라미터 원문 문자열을 양의 정수로 바꾼다.
 * `abc`, `0`, `-1`, `1.5`, `01`, `1e3`, ` 1`, `+1`, `1.0`, JS 안전 정수 초과는 400.
 * 실패 응답은 전역 예외 필터가 공통 형식 `{ error: { code: 'BAD_REQUEST', ... } }` 으로 바꾼다.
 *
 * `@Param()` 에 붙이면 전역 `ValidationPipe({ transform: true })` 가 먼저 `+value` 로 바꿔 버리므로
 * 원문을 그대로 넘기는 `@PositiveIntParam()` 데코레이터로 쓴다.
 */
export class ParsePositiveIntPipe implements PipeTransform<unknown, number> {
  constructor(private readonly name = 'id') {}

  transform(value: unknown): number {
    if (typeof value === 'string' && POSITIVE_INT_PATTERN.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) {
        return parsed;
      }
    }
    throw new BadRequestException(`${this.name} 는 양의 정수여야 합니다.`);
  }
}
