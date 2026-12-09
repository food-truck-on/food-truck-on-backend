import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FoodTrucksRepository } from '../food-trucks/food-trucks.repository.js';
import type { StoreSession } from './session.model.js';
import { SessionsRepository } from './sessions.repository.js';

export const SESSION_NOT_FOUND_MESSAGE = '영업 세션을 찾을 수 없습니다.';
export const SESSION_FORBIDDEN_MESSAGE = '내 영업 세션이 아닙니다.';

/**
 * `/sessions/:sessionId/...` 경로의 소유자 확인.
 * 위치 설정·오픈·종료·어제 메뉴 가져오기 API 가 같은 규칙을 쓰도록 한 곳에 둔다.
 */
@Injectable()
export class SessionOwnershipService {
  constructor(
    private readonly sessions: SessionsRepository,
    private readonly foodTrucks: FoodTrucksRepository,
  ) {}

  /**
   * 세션이 `ownerId` 사장님 트럭의 세션인지 확인하고 세션을 돌려준다.
   * - 세션이 없으면 404 (트럭이 사라진 세션도 없는 것으로 본다).
   * - 있지만 다른 사장님 트럭의 세션이면 403.
   */
  async assertOwnedSession(
    sessionId: number,
    ownerId: number,
  ): Promise<StoreSession> {
    const session = await this.sessions.findById(sessionId);
    if (!session) {
      throw new NotFoundException(SESSION_NOT_FOUND_MESSAGE);
    }
    const foodTruck = await this.foodTrucks.findById(session.foodTruckId);
    if (!foodTruck) {
      throw new NotFoundException(SESSION_NOT_FOUND_MESSAGE);
    }
    if (foodTruck.ownerId !== ownerId) {
      throw new ForbiddenException(SESSION_FORBIDDEN_MESSAGE);
    }
    return session;
  }
}
