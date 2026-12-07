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

/** http-errors 관례의 `status`/`statusCode` 가 4xx 정수면 그 값을, 아니면 undefined. */
function readHttpErrorStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) {
    return undefined;
  }
  const { status, statusCode } = exception as Record<string, unknown>;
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

    // http-errors 관례(Express body-parser 등): status/statusCode 가 4xx 면 클라이언트 오류다.
    const status = readHttpErrorStatus(exception);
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
