import type { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { ParsePositiveIntPipe } from '../pipes/parse-positive-int.pipe.js';
import {
  PositiveIntParam,
  readRawParam,
} from './positive-int-param.decorator.js';

function contextWithParams(params: Record<string, string>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ params }) }),
  } as unknown as ExecutionContext;
}

describe('PositiveIntParam', () => {
  it('readRawParam 은 경로 파라미터 원문 문자열을 그대로 읽는다', () => {
    const context = contextWithParams({ foodTruckId: '01' });

    expect(readRawParam('foodTruckId', context)).toBe('01');
    expect(readRawParam('locationId', context)).toBeUndefined();
  });

  it('이름과 ParsePositiveIntPipe 를 단 커스텀 파라미터로 등록한다', () => {
    class Target {
      handler(_id: number): void {}
    }
    PositiveIntParam('foodTruckId')(Target.prototype, 'handler', 0);

    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      Target,
      'handler',
    ) as Record<string, { data: unknown; pipes: unknown[] }>;
    const [arg] = Object.values(args);

    expect(arg.data).toBe('foodTruckId');
    expect(arg.pipes).toHaveLength(1);
    expect(arg.pipes[0]).toBeInstanceOf(ParsePositiveIntPipe);
  });
});
