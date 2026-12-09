import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { User } from '../../users/user.model.js';
import type { AuthenticatedRequest } from '../authenticated-request.js';

export function getCurrentUser(context: ExecutionContext): User {
  const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.user) {
    // JwtAuthGuard 없이 쓰인 경우. 인증되지 않은 것으로 본다.
    throw new UnauthorizedException();
  }
  return request.user;
}

/** JwtAuthGuard 가 붙인 현재 사용자. 가드와 함께 써야 한다. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): User => getCurrentUser(context),
);
