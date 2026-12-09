import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

export interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
  };
}

const STATUS_CODE_MAP: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
};

const INTERNAL_ERROR_CODE = 'INTERNAL_SERVER_ERROR';
const INTERNAL_ERROR_MESSAGE = '서버 내부 오류가 발생했습니다.';
const DEFAULT_CLIENT_ERROR_CODE = 'BAD_REQUEST';

/** `HttpStatus` 숫자 → 열거형 이름 (예: 413 → PAYLOAD_TOO_LARGE). */
const HTTP_STATUS_NAMES: Partial<Record<number, string>> = Object.fromEntries(
  Object.entries(HttpStatus)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, value]) => [value, name]),
);

function isClientErrorStatus(status: unknown): status is number {
  return (
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 499
  );
}

/**
 * body-parser 가 던지는 http-errors 객체(`type` 문자열, `expose === true`)이고
 * `status`/`statusCode` 가 4xx 정수면 그 값을, 아니면 undefined.
 * Supabase SDK 오류(AuthApiError 등)처럼 `status` 만 4xx 인 일반 오류는 여기에 해당하지 않는다.
 *
 * Nest Express 어댑터(`@nestjs/platform-express` ExpressAdapter)는 4xx http-errors 를
 * 보통 `HttpException`(cause 에 원본)으로 감싸 넘기므로, 그 경우는 위의 HttpException 분기가 처리한다.
 * 이 함수는 감싸지지 않은 원본이 그대로 들어온 경우(어댑터 동작 변경, 다른 경로)를 위한 방어 경로다.
 */
function readBodyParserErrorStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) {
    return undefined;
  }
  const { type, expose, status, statusCode } = exception as Record<
    string,
    unknown
  >;
  if (typeof type !== 'string' || expose !== true) {
    return undefined;
  }
  if (isClientErrorStatus(status)) {
    return status;
  }
  return isClientErrorStatus(statusCode) ? statusCode : undefined;
}

/**
 * 모든 예외를 API 명세의 공통 에러 형식 `{ error: { code, message } }` 으로 바꾼다.
 * 예외 응답 객체에 `code` 가 있으면 상태별 기본 code 보다 우선한다.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toErrorResponse(exception);
    response.status(status).json(body);
  }

  toErrorResponse(exception: unknown): {
    status: number;
    body: ErrorResponseBody;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (isClientErrorStatus(status)) {
        return this.clientError(
          status,
          exception.getResponse(),
          exception.message,
        );
      }
      this.logger.error(exception.stack);
      return this.internalError();
    }

    // 방어 경로: 어댑터가 HttpException 으로 감싸지 않은 body-parser 오류(http-errors, expose=true)만
    // 4xx 로 답한다. 보통은 어댑터가 감싸 넘기므로 위 HttpException 분기에서 처리된다.
    // 그 밖의 외부 라이브러리 오류는 status 가 4xx 여도 원문을 숨기고 500 으로 답한다.
    const status = readBodyParserErrorStatus(exception);
    if (status !== undefined) {
      // 일반 오류의 `code`(예: Node 의 ERR_*)는 API code 로 쓰지 않는다. message 만 넘긴다.
      const message =
        this.readString(exception as object, 'message') ??
        `요청을 처리할 수 없습니다. (HTTP ${status})`;
      return this.clientError(status, message, message);
    }

    this.logger.error(
      exception instanceof Error ? exception.stack : String(exception),
    );
    return this.internalError();
  }

  /**
   * 4xx 는 상태를 유지한다.
   * code 는 명시 `code` → 매핑 표 → `HttpStatus` 이름 → `BAD_REQUEST` 순으로 정한다.
   */
  private clientError(
    status: number,
    payload: string | object,
    fallbackMessage: string,
  ): { status: number; body: ErrorResponseBody } {
    const mappedCode = STATUS_CODE_MAP[status];
    const code =
      this.readString(payload, 'code') ??
      mappedCode ??
      HTTP_STATUS_NAMES[status] ??
      DEFAULT_CLIENT_ERROR_CODE;
    if (mappedCode === undefined) {
      this.logger.warn(
        `매핑 표에 없는 4xx 응답: status=${status} code=${code}`,
      );
    }
    return {
      status,
      body: {
        error: {
          code,
          message: this.readMessage(payload) ?? fallbackMessage,
        },
      },
    };
  }

  private internalError(): { status: number; body: ErrorResponseBody } {
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        error: { code: INTERNAL_ERROR_CODE, message: INTERNAL_ERROR_MESSAGE },
      },
    };
  }

  private readMessage(payload: string | object): string | undefined {
    if (typeof payload === 'string') {
      return payload;
    }
    const message = (payload as Record<string, unknown>).message;
    if (Array.isArray(message)) {
      return message.map(String).join(', ');
    }
    return typeof message === 'string' ? message : undefined;
  }

  private readString(
    payload: string | object,
    key: string,
  ): string | undefined {
    if (typeof payload !== 'object' || payload === null) {
      return undefined;
    }
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
  }
}
