import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { FoodTruck } from '../food-trucks/food-truck.model.js';
import type { FoodTrucksRepository } from '../food-trucks/food-trucks.repository.js';
import type { StoreSession } from './session.model.js';
import {
  SESSION_FORBIDDEN_MESSAGE,
  SESSION_NOT_FOUND_MESSAGE,
  SessionOwnershipService,
} from './session-ownership.service.js';
import type { SessionsRepository } from './sessions.repository.js';

const truck: FoodTruck = {
  id: 3,
  ownerId: 7,
  name: '타코야끼 달인',
  description: null,
  shareSlug: 'a1b2c3d4e5',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const session: StoreSession = {
  id: 10,
  foodTruckId: 3,
  sessionDate: '2026-12-09',
  status: 'preparing',
  locationId: null,
  locationLabel: null,
  latitude: null,
  longitude: null,
  openTime: null,
  closeTime: null,
  openedAt: null,
  closedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setup(
  foundSession: StoreSession | null,
  foundTruck: FoodTruck | null = truck,
) {
  const findSession = vi.fn(async () => foundSession);
  const findTruck = vi.fn(async () => foundTruck);
  const service = new SessionOwnershipService(
    { findById: findSession } as unknown as SessionsRepository,
    { findById: findTruck } as unknown as FoodTrucksRepository,
  );
  return { service, findSession, findTruck };
}

describe('SessionOwnershipService.assertOwnedSession', () => {
  it('내 트럭의 세션이면 세션을 돌려준다', async () => {
    const { service, findSession, findTruck } = setup(session);

    await expect(service.assertOwnedSession(10, 7)).resolves.toBe(session);
    expect(findSession).toHaveBeenCalledWith(10);
    expect(findTruck).toHaveBeenCalledWith(3);
  });

  it('세션이 없으면 고정 메시지의 404 이고 트럭은 조회하지 않는다', async () => {
    const { service, findTruck } = setup(null);

    const error = await service
      .assertOwnedSession(10, 7)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      SESSION_NOT_FOUND_MESSAGE,
    );
    expect(findTruck).not.toHaveBeenCalled();
  });

  it('세션의 트럭이 없으면 404', async () => {
    const { service } = setup(session, null);

    await expect(service.assertOwnedSession(10, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('다른 사장님 트럭의 세션이면 고정 메시지의 403', async () => {
    const { service } = setup(session);

    const error = await service
      .assertOwnedSession(10, 8)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(
      SESSION_FORBIDDEN_MESSAGE,
    );
  });

  it('저장소 오류는 그대로 전파한다', async () => {
    const service = new SessionOwnershipService(
      {
        findById: async () => {
          throw new Error('db down');
        },
      } as unknown as SessionsRepository,
      { findById: async () => truck } as unknown as FoodTrucksRepository,
    );

    await expect(service.assertOwnedSession(10, 7)).rejects.toThrow('db down');
  });
});
