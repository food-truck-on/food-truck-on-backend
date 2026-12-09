import type { BoundingBox } from '../../src/common/geo/distance.js';
import {
  NEARBY_SESSION_STATUSES,
  type NearbySessionCandidate,
  type NearbySessionStatus,
} from '../../src/customer/customer.model.js';
import { NEARBY_MAX_CANDIDATES } from '../../src/customer/customer.repository.js';
import type { InMemoryFoodTrucksRepository } from './food-truck-fakes.js';
import type { InMemorySessionsRepository } from './session-fakes.js';

/**
 * 실제 Supabase 대신 쓰는 메모리 손님 조회 저장소. 세션·트럭 가짜 저장소를 읽어
 * 실제 쿼리의 의미(오늘 날짜, `preparing`·`open`, 좌표 있음, 경계 상자, 트럭 임베드,
 * id 오름차순, 최대 `NEARBY_MAX_CANDIDATES` 개)를 흉내 낸다.
 */
export class InMemoryCustomerRepository {
  /** 설정하면 `findTodayCandidates` 가 이 오류로 거절한다(한 번). */
  findTodayCandidatesError: Error | null = null;
  /** 마지막 `findTodayCandidates` 호출 인자 */
  lastQuery: { date: string; box: BoundingBox } | null = null;

  constructor(
    private readonly sessions: InMemorySessionsRepository,
    private readonly foodTrucks: InMemoryFoodTrucksRepository,
  ) {}

  findTodayCandidates(
    date: string,
    box: BoundingBox,
  ): Promise<NearbySessionCandidate[]> {
    this.lastQuery = { date, box };
    const failure = this.findTodayCandidatesError;
    this.findTodayCandidatesError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    const statuses: readonly string[] = NEARBY_SESSION_STATUSES;
    const candidates: NearbySessionCandidate[] = [];
    const sorted = [...this.sessions.sessions.values()].sort(
      (a, b) => a.id - b.id,
    );
    for (const session of sorted) {
      const { latitude, longitude } = session;
      if (
        session.sessionDate !== date ||
        !statuses.includes(session.status) ||
        latitude === null ||
        longitude === null ||
        latitude < box.minLatitude ||
        latitude > box.maxLatitude ||
        (box.longitude !== null &&
          (longitude < box.longitude.min || longitude > box.longitude.max))
      ) {
        continue;
      }
      const truck = this.foodTrucks.foodTrucks.get(session.foodTruckId);
      candidates.push({
        foodTruckId: session.foodTruckId,
        status: session.status as NearbySessionStatus,
        locationLabel: session.locationLabel,
        latitude,
        longitude,
        openTime: session.openTime,
        closeTime: session.closeTime,
        foodTruck: truck
          ? { id: truck.id, shareSlug: truck.shareSlug, name: truck.name }
          : null,
      });
    }
    return Promise.resolve(candidates.slice(0, NEARBY_MAX_CANDIDATES));
  }

  clear(): void {
    this.findTodayCandidatesError = null;
    this.lastQuery = null;
  }
}
