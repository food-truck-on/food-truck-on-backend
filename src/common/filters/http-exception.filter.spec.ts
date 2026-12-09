import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { MockInstance } from 'vitest';
import { HttpExceptionFilter } from './http-exception.filter.js';

function createHost() {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();
  let warn: MockInstance<Logger['warn']>;
  let logError: MockInstance<Logger['error']>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [new BadRequestException('잘못된 요청'), 400, 'BAD_REQUEST'],
    [new UnauthorizedException('토큰 없음'), 401, 'UNAUTHORIZED'],
    [new ForbiddenException('권한 없음'), 403, 'FORBIDDEN'],
    [new NotFoundException('없음'), 404, 'NOT_FOUND'],
    [new ConflictException('충돌'), 409, 'CONFLICT'],
    [new ThrottlerException('요청이 너무 많음'), 429, 'TOO_MANY_REQUESTS'],
  ])('%s 를 상태 %i, code %s 로 바꾼다', (exception, status, code) => {
    const { host, status: statusFn, json } = createHost();

    filter.catch(exception, host);

    expect(statusFn).toHaveBeenCalledWith(status);
    expect(json).toHaveBeenCalledWith({
      error: { code, message: exception.message },
    });
  });

  it('예외가 직접 실어 보낸 code 를 우선한다', () => {
    const { host, status, json } = createHost();

    filter.catch(
      new HttpException(
        { code: 'FOOD_TRUCK_ALREADY_EXISTS', message: '이미 등록됨' },
        HttpStatus.CONFLICT,
      ),
      host,
    );

    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith({
      error: { code: 'FOOD_TRUCK_ALREADY_EXISTS', message: '이미 등록됨' },
    });
  });

  it('ValidationPipe 의 메시지 배열을 한 문자열로 합친다', () => {
    const { host, json } = createHost();

    filter.catch(
      new BadRequestException([
        'name must be a string',
        'price must be a number',
      ]),
      host,
    );

    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'BAD_REQUEST',
        message: 'name must be a string, price must be a number',
      },
    });
  });

  it('HttpException 이 아닌 오류는 내부 정보를 숨기고 500 으로 답한다', () => {
    const { host, status, json } = createHost();

    filter.catch(new Error('db password leaked'), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
  });

  it('매핑되지 않은 상태(예: 503)는 500 INTERNAL_SERVER_ERROR 로 답한다', () => {
    const { host, status, json } = createHost();

    filter.catch(
      new HttpException('upstream down', HttpStatus.SERVICE_UNAVAILABLE),
      host,
    );

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
  });

  it.each([
    [HttpStatus.UNPROCESSABLE_ENTITY, 'UNPROCESSABLE_ENTITY'],
    [HttpStatus.METHOD_NOT_ALLOWED, 'METHOD_NOT_ALLOWED'],
  ])(
    '매핑 표에 없는 4xx(%i)는 상태를 유지하고 code 는 %s 로 답한다',
    (statusCode, code) => {
      const { host, status, json } = createHost();

      filter.catch(new HttpException('클라이언트 오류', statusCode), host);

      expect(status).toHaveBeenCalledWith(statusCode);
      expect(json).toHaveBeenCalledWith({
        error: { code, message: '클라이언트 오류' },
      });
    },
  );

  it('매핑 표에 없는 4xx 라도 명시 code 를 우선한다', () => {
    const { host, status, json } = createHost();

    filter.catch(
      new HttpException(
        { code: 'MENU_PRICE_INVALID', message: '가격이 올바르지 않음' },
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
      host,
    );

    expect(status).toHaveBeenCalledWith(422);
    expect(json).toHaveBeenCalledWith({
      error: { code: 'MENU_PRICE_INVALID', message: '가격이 올바르지 않음' },
    });
  });

  it('매핑 표에 없는 4xx 는 warn 로그를 남기고, 매핑된 4xx 는 남기지 않는다', () => {
    const { host } = createHost();

    filter.catch(new NotFoundException('없음'), host);
    filter.catch(
      new HttpException('too many', HttpStatus.TOO_MANY_REQUESTS),
      host,
    );
    expect(warn).not.toHaveBeenCalled();

    filter.catch(
      new HttpException('unprocessable', HttpStatus.UNPROCESSABLE_ENTITY),
      host,
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('422');
  });

  it('body-parser 오류(type 문자열, expose=true, 4xx)는 그 상태와 HTTP 상태 이름 code 로 답한다', () => {
    const { host, status, json } = createHost();
    const error = Object.assign(new Error('request entity too large'), {
      status: 413,
      statusCode: 413,
      type: 'entity.too.large',
      expose: true,
      code: 'ERR_SHOULD_NOT_LEAK',
    });

    filter.catch(error, host);

    expect(status).toHaveBeenCalledWith(413);
    expect(json).toHaveBeenCalledWith({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'request entity too large' },
    });
  });

  it('Express 어댑터가 감싼 body-parser 오류(HttpException + cause)는 413 PAYLOAD_TOO_LARGE 로 답한다', () => {
    const { host, status, json } = createHost();
    const cause = Object.assign(new Error('request entity too large'), {
      status: 413,
      statusCode: 413,
      type: 'entity.too.large',
      expose: true,
    });

    filter.catch(
      new HttpException('request entity too large', 413, { cause }),
      host,
    );

    expect(status).toHaveBeenCalledWith(413);
    expect(json).toHaveBeenCalledWith({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'request entity too large' },
    });
  });

  it('status 가 5xx 인 일반 오류는 500 으로 숨긴다', () => {
    const { host, status, json } = createHost();

    filter.catch(
      Object.assign(new Error('bad gateway'), { status: 502 }),
      host,
    );

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
  });

  it('status 가 4xx 인 Supabase SDK 오류(AuthApiError 모양)는 원문을 숨기고 500 으로 답한다', () => {
    const { host, status, json } = createHost();
    const error = Object.assign(new Error('User already registered'), {
      name: 'AuthApiError',
      status: 400,
      code: 'user_already_exists',
    });

    filter.catch(error, host);

    expect(logError).toHaveBeenCalledWith(error.stack);
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
  });

  it.each([
    ['type·expose 없음', { status: 413 }],
    [
      'expose 가 false',
      { status: 413, type: 'entity.too.large', expose: false },
    ],
    ['type 이 문자열 아님', { status: 413, type: 1, expose: true }],
  ])('%s 인 4xx 일반 오류는 500 으로 숨긴다', (_label, props) => {
    const { host, status, json } = createHost();

    filter.catch(Object.assign(new Error('leak me'), props), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 내부 오류가 발생했습니다.',
      },
    });
  });

  it('이름 없는 4xx 상태(499)의 HttpException 은 상태를 유지하고 BAD_REQUEST 로 답한다', () => {
    const { host, status, json } = createHost();

    filter.catch(new HttpException('x', 499), host);

    expect(status).toHaveBeenCalledWith(499);
    expect(json).toHaveBeenCalledWith({
      error: { code: 'BAD_REQUEST', message: 'x' },
    });
  });
});
