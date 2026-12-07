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

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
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
});
