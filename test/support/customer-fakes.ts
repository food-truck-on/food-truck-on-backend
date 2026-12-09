import type { BoundingBox } from '../../src/common/geo/distance.js';
import {
  NEARBY_SESSION_STATUSES,
  type CustomerFoodTruck,
  type CustomerMenu,
  type CustomerSessionMenu,
  type CustomerTodaySession,
  type MenuSoldOutDate,
  type NearbySessionCandidate,
  type NearbySessionStatus,
} from '../../src/customer/customer.model.js';
import { NEARBY_MAX_CANDIDATES } from '../../src/customer/customer.repository.js';
import type { InMemoryFoodTrucksRepository } from './food-truck-fakes.js';
import type { InMemoryMenusRepository } from './menu-fakes.js';
import type { InMemorySessionsRepository } from './session-fakes.js';

/**
 * 실제 Supabase 대신 쓰는 메모리 손님 조회 저장소. 세션·트럭(·메뉴) 가짜 저장소를 읽어
 * 실제 쿼리의 의미(오늘 날짜, `preparing`·`open`, 좌표 있음, 경계 상자, 트럭 임베드,
 * id 오름차순, 최대 `NEARBY_MAX_CANDIDATES` 개)를 흉내 낸다.
 * 상세(CUSTOMER-2) 조회는 메뉴 가짜 저장소를 이어야(세 번째 인자) 쓸 수 있다.
 */
export class InMemoryCustomerRepository {
  /** 설정하면 `findTodayCandidates` 가 이 오류로 거절한다(한 번). */
  findTodayCandidatesError: Error | null = null;
  /** 마지막 `findTodayCandidates` 호출 인자 */
  lastQuery: { date: string; box: BoundingBox } | null = null;
  /** 설정하면 `findFoodTruckByShareSlug` 가 이 오류로 거절한다(한 번). */
  findFoodTruckByShareSlugError: Error | null = null;
  /** `findFoodTruckByShareSlug` 호출 인자(형식이 틀린 슬러그는 DB 를 조회하지 않는지 확인용) */
  readonly shareSlugLookups: string[] = [];
  /** `findMenuSoldOutDates` 호출 인자 */
  readonly soldOutLookups: number[][] = [];

  constructor(
    private readonly sessions: InMemorySessionsRepository,
    private readonly foodTrucks: InMemoryFoodTrucksRepository,
    private readonly menus?: InMemoryMenusRepository,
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

  findFoodTruckByShareSlug(
    shareSlug: string,
  ): Promise<CustomerFoodTruck | null> {
    this.shareSlugLookups.push(shareSlug);
    const failure = this.findFoodTruckByShareSlugError;
    this.findFoodTruckByShareSlugError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    for (const truck of this.foodTrucks.foodTrucks.values()) {
      if (truck.shareSlug === shareSlug) {
        return Promise.resolve({
          id: truck.id,
          name: truck.name,
          description: truck.description,
        });
      }
    }
    return Promise.resolve(null);
  }

  findTodaySession(
    foodTruckId: number,
    date: string,
  ): Promise<CustomerTodaySession | null> {
    const session = this.sessions.find(foodTruckId, date);
    return Promise.resolve(
      session
        ? {
            id: session.id,
            status: session.status,
            locationLabel: session.locationLabel,
            latitude: session.latitude,
            longitude: session.longitude,
            openTime: session.openTime,
            closeTime: session.closeTime,
          }
        : null,
    );
  }

  findActiveMenus(foodTruckId: number): Promise<CustomerMenu[]> {
    return Promise.resolve(
      [...this.linkedMenus().menus.values()]
        .filter((menu) => menu.foodTruckId === foodTruckId && menu.isActive)
        .sort((a, b) => a.id - b.id)
        .map(({ id, name, price, soldOutDate }) => ({
          id,
          name,
          price,
          soldOutDate,
        })),
    );
  }

  findSessionMenus(sessionId: number): Promise<CustomerSessionMenu[]> {
    return Promise.resolve(
      this.sessions
        .snapshotsOf(sessionId)
        .map(({ id, menuId, name, price }) => ({ id, menuId, name, price })),
    );
  }

  findMenuSoldOutDates(
    foodTruckId: number,
    menuIds: number[],
  ): Promise<MenuSoldOutDate[]> {
    this.soldOutLookups.push([...menuIds]);
    const menus = this.linkedMenus().menus;
    const found: MenuSoldOutDate[] = [];
    for (const id of menuIds) {
      const menu = menus.get(id);
      if (menu && menu.foodTruckId === foodTruckId) {
        found.push({ id: menu.id, soldOutDate: menu.soldOutDate });
      }
    }
    return Promise.resolve(found);
  }

  clear(): void {
    this.findTodayCandidatesError = null;
    this.lastQuery = null;
    this.findFoodTruckByShareSlugError = null;
    this.shareSlugLookups.length = 0;
    this.soldOutLookups.length = 0;
  }

  private linkedMenus(): InMemoryMenusRepository {
    if (!this.menus) {
      throw new Error(
        'InMemoryCustomerRepository: 메뉴 가짜 저장소를 잇지 않음',
      );
    }
    return this.menus;
  }
}
