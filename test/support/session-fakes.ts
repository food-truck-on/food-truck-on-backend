import type {
  CreateStoreSessionInput,
  SessionLocationPatch,
  SessionMenu,
  SessionMenuSnapshotInput,
  StoreSession,
} from '../../src/sessions/session.model.js';
import {
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
} from '../../src/sessions/sessions.repository.js';
import type { InMemoryLocationsRepository } from './location-fakes.js';

/** numeric(10, 7) 처럼 소수 7자리로 맞춘다. */
function toNumeric7(value: number): number {
  return Number(value.toFixed(7));
}

/** DB `time` 처럼 `HH:mm` 을 `HH:mm:ss` 로 저장한다. */
function toDbTime(value: string | null): string | null {
  return value === null ? null : `${value}:00`;
}

/**
 * 실제 Supabase 대신 쓰는 메모리 영업 세션 저장소(`store_sessions`·`session_menus`).
 * (food_truck_id, session_date) unique 를 흉내 내고, id 는 DB identity 처럼 다시 쓰지 않는다.
 */
export class InMemorySessionsRepository {
  readonly sessions = new Map<number, StoreSession>();
  readonly sessionMenus = new Map<number, SessionMenu>();
  /**
   * `create` 가 INSERT 하기 직전에 한 번 부른다. 동시 생성 경쟁을 재현할 때
   * 다른 요청이 먼저 세션을 만든 것처럼 `seed` 를 부르게 한다.
   */
  beforeCreate: (() => void) | null = null;
  /**
   * `updateLocation` 이 UPDATE 하기 직전에 한 번 부른다. 확인 뒤 다른 요청이
   * 세션을 종료하거나 장소를 지운 경쟁을 재현할 때 쓴다.
   */
  beforeUpdateLocation: (() => void) | null = null;
  /**
   * `markOpen` 이 UPDATE 하기 직전에 한 번 부른다. 확인 뒤 다른 요청이
   * 먼저 오픈한 경쟁을 재현할 때 쓴다.
   */
  beforeMarkOpen: (() => void) | null = null;
  /** 설정하면 `insertSessionMenus` 가 아무것도 넣지 않고 이 오류로 거절한다(한 번). */
  insertSessionMenusError: Error | null = null;
  /**
   * true 면 `insertSessionMenus` 가 행은 넣은 뒤 오류로 거절한다(한 번).
   * DB 에는 들어갔지만 응답이 실패한 경우(네트워크 등)를 재현한다.
   */
  insertSessionMenusFailAfterInsert = false;
  /** 설정하면 `deleteSessionMenus` 가 아무것도 지우지 않고 이 오류로 거절한다(한 번). */
  deleteSessionMenusError: Error | null = null;
  /**
   * true 면 `linkSessionMenus` 가 아무것도 바꾸지 않고 0(행)을 돌려준다(한 번).
   * 확인 뒤 스냅샷이 지워져 갱신된 행이 없는 경우를 재현한다.
   */
  linkSessionMenusNoRows = false;
  private linkedLocations: InMemoryLocationsRepository | null = null;
  private nextId = 1;
  private nextMenuId = 1;

  findById(id: number): Promise<StoreSession | null> {
    const session = this.sessions.get(id);
    return Promise.resolve(session ? { ...session } : null);
  }

  findByFoodTruckAndDate(
    foodTruckId: number,
    date: string,
  ): Promise<StoreSession | null> {
    const session = this.find(foodTruckId, date);
    return Promise.resolve(session ? { ...session } : null);
  }

  create(input: CreateStoreSessionInput): Promise<StoreSession> {
    const hook = this.beforeCreate;
    this.beforeCreate = null;
    hook?.();
    if (this.find(input.foodTruckId, input.sessionDate)) {
      // 실제 저장소가 23505(store_sessions_food_truck_id_session_date_key)에서 던지는 오류
      return Promise.reject(new SessionAlreadyExistsError());
    }
    return Promise.resolve({ ...this.seed(input) });
  }

  /** 장소 가짜 저장소를 이으면 `location_id` FK(없는 장소면 거절)를 흉내 낸다. */
  linkLocations(locations: InMemoryLocationsRepository): void {
    this.linkedLocations = locations;
  }

  /** 실제 저장소처럼 `closed` 가 아닌 세션만 갱신한다. 없으면 null. */
  updateLocation(
    sessionId: number,
    patch: SessionLocationPatch,
  ): Promise<StoreSession | null> {
    const hook = this.beforeUpdateLocation;
    this.beforeUpdateLocation = null;
    hook?.();
    const session = this.sessions.get(sessionId);
    if (!session || session.status === 'closed') {
      return Promise.resolve(null);
    }
    if (
      patch.locationId !== null &&
      this.linkedLocations &&
      !this.linkedLocations.locations.has(patch.locationId)
    ) {
      // 실제 저장소가 23503(store_sessions_location_id_fkey)에서 던지는 오류
      return Promise.reject(new SessionLocationNotFoundError());
    }
    session.locationId = patch.locationId;
    session.locationLabel = patch.locationLabel;
    session.latitude = toNumeric7(patch.latitude);
    session.longitude = toNumeric7(patch.longitude);
    if (patch.openTime !== undefined) {
      session.openTime = toDbTime(patch.openTime);
    }
    if (patch.closeTime !== undefined) {
      session.closeTime = toDbTime(patch.closeTime);
    }
    session.updatedAt = new Date();
    return Promise.resolve({ ...session });
  }

  /** 실제 저장소처럼 `preparing` 세션만 `open` 으로 바꾼다. 아니면 null(0행). */
  markOpen(sessionId: number, openedAt: Date): Promise<StoreSession | null> {
    const hook = this.beforeMarkOpen;
    this.beforeMarkOpen = null;
    hook?.();
    return Promise.resolve(
      this.transition(sessionId, 'preparing', {
        status: 'open',
        openedAt: new Date(openedAt),
      }),
    );
  }

  /** 실제 저장소처럼 `open` 세션만 `preparing`·`openedAt = null` 로 되돌린다. */
  revertOpen(sessionId: number): Promise<StoreSession | null> {
    return Promise.resolve(
      this.transition(sessionId, 'open', {
        status: 'preparing',
        openedAt: null,
      }),
    );
  }

  /** 실제 저장소처럼 `open` 세션만 `closed` 로 바꾼다. 아니면 null(0행). */
  markClosed(sessionId: number, closedAt: Date): Promise<StoreSession | null> {
    return Promise.resolve(
      this.transition(sessionId, 'open', {
        status: 'closed',
        closedAt: new Date(closedAt),
      }),
    );
  }

  /** 한 번의 INSERT 처럼 전부 넣거나(성공) 하나도 넣지 않는다(`insertSessionMenusError`). */
  insertSessionMenus(
    sessionId: number,
    menus: SessionMenuSnapshotInput[],
  ): Promise<SessionMenu[]> {
    const failure = this.insertSessionMenusError;
    this.insertSessionMenusError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    const inserted = menus.map((menu) => ({
      ...this.addSessionMenu(sessionId, menu),
    }));
    if (this.insertSessionMenusFailAfterInsert) {
      this.insertSessionMenusFailAfterInsert = false;
      return Promise.reject(new Error('response lost (secret detail)'));
    }
    return Promise.resolve(inserted);
  }

  /** 세션의 스냅샷을 모두 지운다(`deleteSessionMenusError` 면 지우지 않고 거절). */
  deleteSessionMenus(sessionId: number): Promise<void> {
    const failure = this.deleteSessionMenusError;
    this.deleteSessionMenusError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    for (const menu of this.snapshotsOf(sessionId)) {
      this.sessionMenus.delete(menu.id);
    }
    return Promise.resolve();
  }

  /** 실제 저장소처럼 그 세션의 스냅샷 중 `sessionMenuIds` 의 `menuId` 를 바꾸고 바뀐 행 수를 돌려준다. */
  linkSessionMenus(
    sessionId: number,
    sessionMenuIds: number[],
    menuId: number,
  ): Promise<number> {
    if (this.linkSessionMenusNoRows) {
      this.linkSessionMenusNoRows = false;
      return Promise.resolve(0);
    }
    let count = 0;
    for (const id of sessionMenuIds) {
      const snapshot = this.sessionMenus.get(id);
      if (snapshot && snapshot.sessionId === sessionId) {
        snapshot.menuId = menuId;
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  listSessionMenus(sessionId: number): Promise<SessionMenu[]> {
    return Promise.resolve(this.snapshotsOf(sessionId).map((m) => ({ ...m })));
  }

  /** 저장소를 거치지 않고 세션을 심는다(시드·경쟁 상대 요청 흉내). */
  seed(
    input: CreateStoreSessionInput & Partial<Omit<StoreSession, 'id'>>,
  ): StoreSession {
    const now = new Date();
    const session: StoreSession = {
      status: 'preparing',
      locationId: null,
      locationLabel: null,
      latitude: null,
      longitude: null,
      openTime: null,
      closeTime: null,
      openedAt: null,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
      ...input,
      id: this.nextId,
    };
    this.sessions.set(session.id, session);
    this.nextId += 1;
    return session;
  }

  /** 세션 메뉴 스냅샷을 심는다(오픈 때 저장된 것처럼). */
  addSessionMenu(
    sessionId: number,
    values: { menuId: number | null; name: string; price: number },
  ): SessionMenu {
    const menu: SessionMenu = {
      id: this.nextMenuId,
      sessionId,
      ...values,
      createdAt: new Date(),
    };
    this.sessionMenus.set(menu.id, menu);
    this.nextMenuId += 1;
    return menu;
  }

  /** 세션의 스냅샷(id 오름차순). FOOD-TRUCK-1 가짜 저장소도 쓴다. */
  snapshotsOf(sessionId: number): SessionMenu[] {
    return [...this.sessionMenus.values()]
      .filter((menu) => menu.sessionId === sessionId)
      .sort((a, b) => a.id - b.id);
  }

  private transition(
    sessionId: number,
    expected: StoreSession['status'],
    values: Partial<StoreSession>,
  ): StoreSession | null {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== expected) {
      return null;
    }
    Object.assign(session, values, { updatedAt: new Date() });
    return { ...session };
  }

  find(foodTruckId: number, date: string): StoreSession | undefined {
    for (const session of this.sessions.values()) {
      if (session.foodTruckId === foodTruckId && session.sessionDate === date) {
        return session;
      }
    }
    return undefined;
  }

  clear(): void {
    this.sessions.clear();
    this.sessionMenus.clear();
    this.beforeCreate = null;
    this.beforeUpdateLocation = null;
    this.beforeMarkOpen = null;
    this.insertSessionMenusError = null;
    this.insertSessionMenusFailAfterInsert = false;
    this.deleteSessionMenusError = null;
    this.linkSessionMenusNoRows = false;
  }
}
