import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ParsePositiveIntPipe } from '../pipes/parse-positive-int.pipe.js';

/** 경로 파라미터 원문 문자열. 없으면 undefined. */
export function readRawParam(name: string, context: ExecutionContext): unknown {
  const request = context.switchToHttp().getRequest<Request>();
  return request.params?.[name];
}

const RawParam = createParamDecorator(readRawParam);

/**
 * 경로 파라미터를 양의 정수로 받는다. 아니면 400 `BAD_REQUEST`.
 *
 * `@Param()` 대신 커스텀 데코레이터를 쓰는 이유: 전역 `ValidationPipe({ transform: true })` 는
 * `@Param()`(type 'param')의 `number` 파라미터를 `+value` 로 먼저 바꿔 `01`·`1e3` 등을 통과시킨다.
 * 커스텀 데코레이터(type 'custom')는 그 변환을 받지 않으므로 원문 문자열을 엄격하게 검사할 수 있다.
 * Swagger 경로 파라미터는 `@ApiParam` 으로 따로 문서화한다.
 */
export function PositiveIntParam(name: string): ParameterDecorator {
  return RawParam(name, new ParsePositiveIntPipe(name));
}
