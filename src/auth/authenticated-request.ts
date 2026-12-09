import type { Request } from 'express';
import type { User } from '../users/user.model.js';

/** JwtAuthGuard 를 통과한 요청. `user` 는 가드가 붙인다. */
export interface AuthenticatedRequest extends Request {
  user?: User;
}
