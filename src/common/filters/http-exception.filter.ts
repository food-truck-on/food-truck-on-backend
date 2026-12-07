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
    if (!(exception instanceof HttpException)) {
      this.logger.error(
        exception instanceof Error ? exception.stack : String(exception),
      );
      return this.internalError();
    }

    const status = exception.getStatus();
    const defaultCode = STATUS_CODE_MAP[status];
    if (defaultCode === undefined) {
      if (status >= 500) {
        this.logger.error(exception.stack);
      }
      return this.internalError();
    }

    const payload = exception.getResponse();
    const explicitCode = this.readString(payload, 'code');
    return {
      status,
      body: {
        error: {
          code: explicitCode ?? defaultCode,
          message: this.readMessage(payload) ?? exception.message,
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
