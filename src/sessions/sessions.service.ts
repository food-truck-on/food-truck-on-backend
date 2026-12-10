import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { todayKst } from '../common/time/kst.js';
import { toHourMinute } from '../common/time/time-of-day.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { FoodTruckOwnershipService } from '../food-trucks/food-truck-ownership.service.js';
import { FoodTrucksRepository } from '../food-trucks/food-trucks.repository.js';
import { buildShareUrl } from '../food-trucks/share-url.js';
import { LocationsRepository } from '../locations/locations.repository.js';
import { LOCATION_NOT_FOUND_MESSAGE } from '../locations/locations.service.js';
import { MenusRepository } from '../menus/menus.repository.js';
import type { TruckOpenedNotice } from '../notifications/notification.model.js';
import { OpenNotificationService } from '../notifications/open-notification.service.js';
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
  SessionOpenRejectedError,
  type SessionOpenRejection,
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
  /** 영업 시작 시간(`HH:mm`). 정하지 않았으면 null */
  openTime: string | null;
  /** 영업 종료 시간(`HH:mm`). 정하지 않았으면 null */
  closeTime: string | null;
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

/** 오픈 DB 함수의 거절 토큰 → 사전 검사와 같은 HTTP 오류(같은 메시지) */
function toOpenHttpError(
  reason: SessionOpenRejection,
): NotFoundException | ConflictException {
  switch (reason) {
    case 'SESSION_NOT_FOUND':
      return new NotFoundException(SESSION_NOT_FOUND_MESSAGE);
    case 'SESSION_NOT_PREPARING':
      return new ConflictException(SESSION_NOT_PREPARING_MESSAGE);
    case 'SESSION_MENU_REQUIRED':
      return new ConflictException(SESSION_MENU_REQUIRED_MESSAGE);
  }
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
    private readonly openNotifications: OpenNotificationService,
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
      openTime: toHourMinute(session.openTime),
      closeTime: toHourMinute(session.closeTime),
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
   * 확인을 통과하면 DB 함수(`open_store_session`, 트랜잭션 하나)를 한 번 부른다. 함수는 세션 행을 잠그고
   * `open`·`opened_at = now` 로 바꾼 뒤, 기존 스냅샷을 지우고 판매 중 메뉴의 이름·가격을 `session_menus` 에
   * 저장한다(품절 여부와 무관). 중간에 실패하면 전부 되돌아가므로 서버의 되돌리기는 없다(DB 오류는 500).
   * 확인 뒤 다른 요청이 먼저 오픈했거나 메뉴가 판매 중지된 경쟁은 함수가 거절하고, 사전 검사와 같은 409 로 바꾼다.
   * 오픈이 성공하면 구독자에게 오픈 알림을 보낸다(기다리지 않는다. 409·404·500 이면 보내지 않는다).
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

    let opened: StoreSession;
    try {
      opened = await this.sessions.openWithSnapshot(sessionId, now);
    } catch (error) {
      if (error instanceof SessionOpenRejectedError) {
        throw toOpenHttpError(error.reason);
      }
      throw error;
    }
    const view: OpenedSessionView = {
      id: opened.id,
      status: 'open',
      openedAt: opened.openedAt ?? now,
      shareUrl: buildShareUrl(
        this.config.get('OAUTH_REDIRECT_URI', { infer: true }),
        foodTruck.shareSlug,
      ),
    };
    this.notifyOpenedInBackground({
      foodTruckId: session.foodTruckId,
      foodTruckName: foodTruck.name,
      sessionId: opened.id,
      latitude: opened.latitude ?? session.latitude,
      longitude: opened.longitude ?? session.longitude,
      locationLabel: opened.locationLabel ?? session.locationLabel,
      shareUrl: view.shareUrl,
    });
    return view;
  }

  /**
   * 오픈 알림을 기다리지 않고 시작한다. 발송이 늦거나 실패해도 오픈 응답(상태 코드·본문·시간)은 그대로다.
   * `notifyOpened` 는 스스로 예외를 잡지만, 혹시 거절하거나 동기 예외를 던져도 로그만 남긴다.
   */
  private notifyOpenedInBackground(notice: TruckOpenedNotice): void {
    const logFailure = (error: unknown) => {
      this.logger.error(
        `오픈 알림 시작 실패: sessionId=${notice.sessionId} ${error instanceof Error ? error.name : 'unknown'}`,
      );
    };
    try {
      void this.openNotifications.notifyOpened(notice).catch(logFailure);
    } catch (error) {
      logFailure(error);
    }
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
      // 확인 뒤 상태가 open 이 아니게 됨. 다른 요청이 먼저 종료한 경우(closed)다.
      throw new ConflictException(SESSION_ALREADY_CLOSED_MESSAGE);
    }
    return { id: closed.id, status: 'closed' };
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
