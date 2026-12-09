import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { todayKst } from '../common/time/kst.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import { FoodTrucksRepository } from '../food-trucks/food-trucks.repository.js';
import { buildShareUrl } from '../food-trucks/share-url.js';
import { LocationsRepository } from '../locations/locations.repository.js';
import { LOCATION_NOT_FOUND_MESSAGE } from '../locations/locations.service.js';
import { MenusRepository } from '../menus/menus.repository.js';
import type {
  SessionLocationPatch,
  StoreSession,
  StoreSessionStatus,
} from './session.model.js';
import {
  SESSION_NOT_FOUND_MESSAGE,
  SessionOwnershipService,
} from './session-ownership.service.js';
import {
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
  SessionsRepository,
} from './sessions.repository.js';

export const SESSION_CLOSED_MESSAGE =
  '영업이 종료된 세션은 위치를 바꿀 수 없습니다.';

/** STORE-SESSION-2 오픈 조건별 409 메시지 */
export const SESSION_NOT_PREPARING_MESSAGE =
  '이미 오픈했거나 영업이 종료된 세션입니다.';
export const SESSION_NOT_TODAY_MESSAGE = '오늘 영업 세션만 오픈할 수 있습니다.';
export const SESSION_LOCATION_REQUIRED_MESSAGE =
  '영업 위치를 먼저 설정해 주세요.';
export const SESSION_MENU_REQUIRED_MESSAGE =
  '판매 중인 메뉴를 1개 이상 등록해 주세요.';

/** STORE-SESSION-3 종료 조건별 409 메시지 */
export const SESSION_NOT_OPENED_MESSAGE = '아직 오픈하지 않은 세션입니다.';
export const SESSION_ALREADY_CLOSED_MESSAGE = '이미 영업이 종료된 세션입니다.';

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

/** 오픈 결과 (STORE-SESSION-2) */
export interface OpenedSessionView {
  id: number;
  status: 'open';
  openedAt: Date;
  /** 손님 공유 페이지 주소(FOOD-TRUCK-1 의 share_url 과 같은 규칙) */
  shareUrl: string;
}

/** 영업 종료 결과 (STORE-SESSION-3) */
export interface ClosedSessionView {
  id: number;
  status: 'closed';
}

/** 로그용 오류 설명 */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** DB `time`(`HH:mm:ss`)을 `HH:mm` 으로 자른다. null 이면 null. */
export function toHourMinute(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}

/**
 * 영업 세션 (STORE-SESSION-1~3, LOCATION-4).
 * `now` 는 오늘 날짜(KST) 계산·오픈/종료 시각에 쓰는 현재 시각이다(테스트에서 고정한다).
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
    private readonly foodTrucks: FoodTrucksRepository,
    private readonly config: ConfigService<EnvironmentVariables, true>,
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

  /**
   * STORE-SESSION-2. 세션 소유자를 확인하고(없음 404, 남의 것 403) 오픈한다.
   * 조건(하나라도 어긋나면 각자 다른 메시지의 409, 이 순서로 본다):
   * `preparing` 상태, 세션 날짜가 오늘(KST), 위치(좌표) 설정됨, 트럭의 판매 중 메뉴 1개 이상.
   * 1. `status = 'preparing'` 조건부 UPDATE 로 `open`·`opened_at = now`. 0행이면(동시 오픈) 409.
   * 2. 그 세션의 기존 스냅샷을 지우고(이전 시도의 잔여 행) 판매 중 메뉴의 이름·가격을
   *    `session_menus` 에 한 번에 저장한다(스냅샷, 품절 여부와 무관). 삭제·저장이
   *    실패하면 상태를 `preparing`·`opened_at = null` 로 되돌리고 500. 되돌리기 실패는 로그만 남긴다.
   */
  async open(
    sessionId: number,
    ownerId: number,
    now: Date = new Date(),
  ): Promise<OpenedSessionView> {
    const session = await this.sessionOwnership.assertOwnedSession(
      sessionId,
      ownerId,
    );
    if (session.status !== 'preparing') {
      throw new ConflictException(SESSION_NOT_PREPARING_MESSAGE);
    }
    if (session.sessionDate !== todayKst(now)) {
      throw new ConflictException(SESSION_NOT_TODAY_MESSAGE);
    }
    if (session.latitude === null || session.longitude === null) {
      throw new ConflictException(SESSION_LOCATION_REQUIRED_MESSAGE);
    }
    const activeMenus = await this.menus.findActiveByFoodTruck(
      session.foodTruckId,
    );
    if (activeMenus.length === 0) {
      throw new ConflictException(SESSION_MENU_REQUIRED_MESSAGE);
    }
    const foodTruck = await this.foodTrucks.findById(session.foodTruckId);
    if (!foodTruck) {
      // 소유자 확인 뒤 트럭이 지워짐. 소유자 확인과 같은 규칙으로 없는 세션으로 본다.
      throw new NotFoundException(SESSION_NOT_FOUND_MESSAGE);
    }

    const opened = await this.sessions.markOpen(sessionId, now);
    if (!opened) {
      throw new ConflictException(SESSION_NOT_PREPARING_MESSAGE);
    }
    try {
      // 이전 오픈 시도에서 남은 스냅샷이 있으면 지우고 새로 저장한다(항상 한 벌).
      await this.sessions.deleteSessionMenus(sessionId);
      await this.sessions.insertSessionMenus(
        sessionId,
        activeMenus.map((menu) => ({
          menuId: menu.id,
          name: menu.name,
          price: menu.price,
        })),
      );
    } catch (error) {
      // 원문은 로그로만 남긴다(응답에는 내보내지 않는다). 오픈을 되돌리고 500.
      this.logger.error(
        `store_sessions.open: 세션 메뉴 스냅샷 갱신(삭제·저장) 실패, 오픈을 되돌림 (sessionId=${sessionId}): ${describe(error)}`,
      );
      await this.revertOpen(sessionId);
      throw new InternalServerErrorException();
    }
    return {
      id: opened.id,
      status: 'open',
      openedAt: opened.openedAt ?? now,
      shareUrl: buildShareUrl(
        this.config.get('OAUTH_REDIRECT_URI', { infer: true }),
        foodTruck.shareSlug,
      ),
    };
  }

  /**
   * STORE-SESSION-3. 세션 소유자를 확인하고(없음 404, 남의 것 403) 영업을 종료한다.
   * `open` 세션만 닫을 수 있다(지난 날짜도 가능). `preparing`·`closed` 면 각자 다른 메시지의 409.
   * `status = 'open'` 조건부 UPDATE 로 `closed`·`closed_at = now`. 0행이면(동시 종료) 409.
   */
  async close(
    sessionId: number,
    ownerId: number,
    now: Date = new Date(),
  ): Promise<ClosedSessionView> {
    const session = await this.sessionOwnership.assertOwnedSession(
      sessionId,
      ownerId,
    );
    if (session.status === 'preparing') {
      throw new ConflictException(SESSION_NOT_OPENED_MESSAGE);
    }
    if (session.status === 'closed') {
      throw new ConflictException(SESSION_ALREADY_CLOSED_MESSAGE);
    }
    const closed = await this.sessions.markClosed(sessionId, now);
    if (!closed) {
      // 확인 뒤 상태가 open 이 아니게 됨. 대개 다른 요청이 먼저 종료한 경우(closed)다.
      // 드물게 진행 중이던 오픈이 스냅샷 갱신 실패로 되돌려져(revertOpen) preparing 이 됐을 수도 있지만,
      // 응답 메시지는 그대로 '이미 종료'로 둔다(다시 조회하면 실제 상태를 알 수 있다).
      throw new ConflictException(SESSION_ALREADY_CLOSED_MESSAGE);
    }
    return { id: closed.id, status: 'closed' };
  }

  /** 오픈 되돌리기. 실패해도 던지지 않고 로그만 남긴다(호출자가 500 을 낸다). */
  private async revertOpen(sessionId: number): Promise<void> {
    try {
      const reverted = await this.sessions.revertOpen(sessionId);
      if (!reverted) {
        this.logger.error(
          `store_sessions.open: 세션 메뉴 저장 실패 뒤 되돌릴 open 세션이 없음 (sessionId=${sessionId})`,
        );
      }
    } catch (error) {
      this.logger.error(
        `store_sessions.open: 세션 메뉴 저장 실패 뒤 오픈 되돌리기 실패 (sessionId=${sessionId}): ${describe(error)}`,
      );
    }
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
