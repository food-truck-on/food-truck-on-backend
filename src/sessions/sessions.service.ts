import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { todayKst } from '../common/time/kst.js';
import { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import { LocationsRepository } from '../locations/locations.repository.js';
import { LOCATION_NOT_FOUND_MESSAGE } from '../locations/locations.service.js';
import { MenusRepository } from '../menus/menus.repository.js';
import type {
  SessionLocationPatch,
  StoreSession,
  StoreSessionStatus,
} from './session.model.js';
import { SessionOwnershipService } from './session-ownership.service.js';
import {
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
  SessionsRepository,
} from './sessions.repository.js';

export const SESSION_CLOSED_MESSAGE =
  '영업이 종료된 세션은 위치를 바꿀 수 없습니다.';

/** 오늘 세션 화면의 메뉴 한 줄 */
export interface TodaySessionMenuView {
  /** `preparing` 이면 메뉴 id, `open`·`closed` 면 세션 메뉴(스냅샷) id */
  id: number;
  name: string;
}

/** 오늘의 세션 조회 결과 (STORE-SESSION-1) */
export interface TodaySessionView {
  id: number;
  /** 세션 날짜(KST, `YYYY-MM-DD`) */
  date: string;
  status: StoreSessionStatus;
  locationLabel: string | null;
  /** `menus` 의 길이 */
  menuCount: number;
  menus: TodaySessionMenuView[];
}

/** 세션 위치 설정 결과 (LOCATION-4). 시간은 `HH:mm` 또는 null. */
export interface SessionLocationView {
  sessionId: number;
  locationLabel: string;
  latitude: number;
  longitude: number;
  openTime: string | null;
  closeTime: string | null;
}

/** DB `time`(`HH:mm:ss`)을 `HH:mm` 으로 자른다. null 이면 null. */
export function toHourMinute(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}

/**
 * 영업 세션 (STORE-SESSION-1, LOCATION-4).
 * `now` 는 오늘 날짜(KST) 계산에 쓰는 현재 시각이다(테스트에서 고정한다).
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly ownership: FoodTruckOwnershipService,
    private readonly sessions: SessionsRepository,
    private readonly menus: MenusRepository,
    private readonly sessionOwnership: SessionOwnershipService,
    private readonly locations: LocationsRepository,
  ) {}

  /**
   * STORE-SESSION-1. 트럭 소유자를 확인하고(없음 404, 남의 것 403) 오늘(KST) 세션을 돌려준다.
   * 없으면 `preparing` 으로 만든다. 동시 생성 경쟁(unique 위반)이면 먼저 만들어진 세션을 다시 조회한다.
   */
  async getToday(
    foodTruckId: number,
    ownerId: number,
    now: Date = new Date(),
  ): Promise<TodaySessionView> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const session = await this.findOrCreate(foodTruckId, todayKst(now));
    const menus = await this.listMenus(session);
    return {
      id: session.id,
      date: session.sessionDate,
      status: session.status,
      locationLabel: session.locationLabel,
      menuCount: menus.length,
      menus,
    };
  }

  /**
   * LOCATION-4. 세션 소유자를 확인하고(없음 404, 남의 것 403) 위치·영업 시간을 바꾼다.
   * - `closed` 세션이면 409. `preparing`·`open` 은 바꿀 수 있다(영업 중 이동).
   * - `locationId` 가 있으면 그 세션 트럭의 장소여야 한다(아니면 404). 좌표·이름은 본문 값을 저장한다.
   * - 확인 뒤 다른 요청이 세션을 종료해 갱신된 행이 없으면 409.
   */
  async setLocation(
    sessionId: number,
    ownerId: number,
    patch: SessionLocationPatch,
  ): Promise<SessionLocationView> {
    const session = await this.sessionOwnership.assertOwnedSession(
      sessionId,
      ownerId,
    );
    if (session.status === 'closed') {
      throw new ConflictException(SESSION_CLOSED_MESSAGE);
    }
    if (patch.locationId !== null) {
      const location = await this.locations.findInFoodTruck(
        session.foodTruckId,
        patch.locationId,
      );
      if (!location) {
        throw new NotFoundException(LOCATION_NOT_FOUND_MESSAGE);
      }
    }
    let updated: StoreSession | null;
    try {
      updated = await this.sessions.updateLocation(sessionId, patch);
    } catch (error) {
      if (error instanceof SessionLocationNotFoundError) {
        throw new NotFoundException(LOCATION_NOT_FOUND_MESSAGE);
      }
      throw error;
    }
    if (!updated) {
      throw new ConflictException(SESSION_CLOSED_MESSAGE);
    }
    return {
      sessionId: updated.id,
      locationLabel: updated.locationLabel ?? patch.locationLabel,
      latitude: updated.latitude ?? patch.latitude,
      longitude: updated.longitude ?? patch.longitude,
      openTime: toHourMinute(updated.openTime),
      closeTime: toHourMinute(updated.closeTime),
    };
  }

  private async findOrCreate(
    foodTruckId: number,
    date: string,
  ): Promise<StoreSession> {
    const existing = await this.sessions.findByFoodTruckAndDate(
      foodTruckId,
      date,
    );
    if (existing) {
      return existing;
    }
    try {
      return await this.sessions.create({ foodTruckId, sessionDate: date });
    } catch (error) {
      if (!(error instanceof SessionAlreadyExistsError)) {
        throw error;
      }
    }
    const created = await this.sessions.findByFoodTruckAndDate(
      foodTruckId,
      date,
    );
    if (!created) {
      // unique 위반이 났는데 다시 조회해도 없음(그 사이 지워짐 등). 정상 흐름에서는 생기지 않는다.
      this.logger.error(
        'store_sessions.getToday: 생성 경쟁 뒤 다시 조회했지만 세션이 없음',
      );
      throw new InternalServerErrorException();
    }
    return created;
  }

  /**
   * 메뉴 목록 규칙. id 오름차순.
   * - `preparing`: 트럭의 판매 중(`is_active`) 메뉴 (id = 메뉴 id)
   * - `open`·`closed`: 오픈 때 저장한 세션 메뉴 스냅샷 (id = 세션 메뉴 id)
   */
  private async listMenus(
    session: StoreSession,
  ): Promise<TodaySessionMenuView[]> {
    const rows =
      session.status === 'preparing'
        ? await this.menus.findActiveByFoodTruck(session.foodTruckId)
        : await this.sessions.listSessionMenus(session.id);
    return rows.map((row) => ({ id: row.id, name: row.name }));
  }
}
