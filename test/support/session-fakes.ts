import { addDays } from '../../src/common/time/kst.js';
import type { Menu } from '../../src/menus/menu.model.js';
import type {
  CreateStoreSessionInput,
  SessionLocationPatch,
  SessionMenu,
  StoreSession,
} from '../../src/sessions/session.model.js';
import {
  MenuImportRejectedError,
  SessionAlreadyExistsError,
  SessionLocationNotFoundError,
  SessionOpenRejectedError,
} from '../../src/sessions/sessions.repository.js';
import type { InMemoryLocationsRepository } from './location-fakes.js';
import type { InMemoryMenusRepository } from './menu-fakes.js';

/** numeric(10, 7) 처럼 소수 7자리로 맞춘다. */
function toNumeric7(value: number): number {
  return Number(value.toFixed(7));
}

/** DB `time` 처럼 `HH:mm` 을 `HH:mm:ss` 로 저장한다. */
function toDbTime(value: string | null): string | null {
  return value === null ? null : `${value}:00`;
}

/**
 * 어제 스냅샷 묶음. DB 함수 `import_yesterday_menus` 의 group by 와 같은 규칙:
 * `menuId` 가 같은 스냅샷은 한 묶음, `menuId` 가 null 인 스냅샷은 각자 한 묶음,
 * 이름·가격은 묶음의 첫(가장 작은 id) 스냅샷 값, 묶음 순서는 첫 스냅샷 순서.
 */
interface SnapshotGroup {
  menuId: number | null;
  name: string;
  price: number;
  sessionMenuIds: number[];
}

function groupSnapshots(snapshots: SessionMenu[]): SnapshotGroup[] {
  const groups: SnapshotGroup[] = [];
  const byMenuId = new Map<number, SnapshotGroup>();
  for (const snapshot of [...snapshots].sort((a, b) => a.id - b.id)) {
    const existing =
      snapshot.menuId === null ? undefined : byMenuId.get(snapshot.menuId);
    if (existing) {
      existing.sessionMenuIds.push(snapshot.id);
      continue;
    }
    const group: SnapshotGroup = {
      menuId: snapshot.menuId,
      name: snapshot.name,
      price: snapshot.price,
      sessionMenuIds: [snapshot.id],
    };
    groups.push(group);
    if (snapshot.menuId !== null) {
      byMenuId.set(snapshot.menuId, group);
    }
  }
  return groups;
}

/**
 * 실제 Supabase 대신 쓰는 메모리 영업 세션 저장소(`store_sessions`·`session_menus`).
 * (food_truck_id, session_date) unique 를 흉내 내고, id 는 DB identity 처럼 다시 쓰지 않는다.
 * DB 함수(`open_store_session`·`import_yesterday_menus`)는 한 번의 동기 처리로 흉내 낸다
 * (중간에 다른 요청이 끼지 않음 = 행 잠금·트랜잭션). 메뉴를 다루므로 `linkMenus` 로 메뉴 가짜 저장소를 이어야 한다.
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
   * `openWithSnapshot` 이 DB 함수를 실행하기 직전에 한 번 부른다. 사전 확인 뒤 다른 요청이
   * 먼저 오픈하거나 메뉴를 판매 중지한 경쟁을 재현할 때 쓴다.
   */
  beforeOpenWithSnapshot: (() => void) | null = null;
  /**
   * 설정하면 `openWithSnapshot` 이 아무것도 바꾸지 않고 이 오류로 거절한다(한 번).
   * DB 함수 실패 = 트랜잭션 롤백(상태·스냅샷 그대로)을 재현한다.
   */
  openWithSnapshotError: Error | null = null;
  /**
   * 설정하면 `importYesterdayMenus` 가 아무것도 바꾸지 않고 이 오류로 거절한다(한 번).
   * DB 함수 실패 = 트랜잭션 롤백(메뉴·스냅샷 그대로)을 재현한다.
   */
  importYesterdayMenusError: Error | null = null;
  private linkedLocations: InMemoryLocationsRepository | null = null;
  private linkedMenus: InMemoryMenusRepository | null = null;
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

  /** 메뉴 가짜 저장소를 잇는다. DB 함수 흉내(오픈 스냅샷·어제 메뉴 가져오기)가 메뉴를 읽고 쓴다. */
  linkMenus(menus: InMemoryMenusRepository): void {
    this.linkedMenus = menus;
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

  /**
   * DB 함수 `open_store_session` 흉내. 한 번에(원자적으로) 처리한다.
   * 세션 없음·preparing 아님·판매 중 메뉴 없음이면 아무것도 바꾸지 않고 SessionOpenRejectedError.
   * 아니면 `open`·`openedAt` 으로 바꾸고, 기존 스냅샷을 지운 뒤 판매 중 메뉴(id 순)를 스냅샷으로 넣는다.
   */
  openWithSnapshot(sessionId: number, openedAt: Date): Promise<StoreSession> {
    const hook = this.beforeOpenWithSnapshot;
    this.beforeOpenWithSnapshot = null;
    hook?.();
    const failure = this.openWithSnapshotError;
    this.openWithSnapshotError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return Promise.reject(new SessionOpenRejectedError('SESSION_NOT_FOUND'));
    }
    if (session.status !== 'preparing') {
      return Promise.reject(
        new SessionOpenRejectedError('SESSION_NOT_PREPARING'),
      );
    }
    const activeMenus = this.menusOf(session.foodTruckId).filter(
      (menu) => menu.isActive,
    );
    if (activeMenus.length === 0) {
      return Promise.reject(
        new SessionOpenRejectedError('SESSION_MENU_REQUIRED'),
      );
    }
    Object.assign(session, {
      status: 'open',
      openedAt: new Date(openedAt),
      updatedAt: new Date(),
    });
    for (const snapshot of this.snapshotsOf(sessionId)) {
      this.sessionMenus.delete(snapshot.id);
    }
    for (const menu of activeMenus) {
      this.addSessionMenu(sessionId, {
        menuId: menu.id,
        name: menu.name,
        price: menu.price,
      });
    }
    return Promise.resolve({ ...session });
  }

  /**
   * DB 함수 `import_yesterday_menus` 흉내. 한 번에(원자적으로) 처리한다.
   * 세션 없음·preparing 아님이면 아무것도 바꾸지 않고 MenuImportRejectedError.
   * 어제(같은 트럭, 날짜 - 1) 스냅샷을 묶어 트럭 메뉴면 되살리고(판매 중이면 그대로),
   * 없으면 스냅샷 이름·가격으로 만들어 어제 스냅샷을 잇는다. 처리한 메뉴를 id 순으로 돌려준다.
   */
  importYesterdayMenus(sessionId: number): Promise<Menu[]> {
    const failure = this.importYesterdayMenusError;
    this.importYesterdayMenusError = null;
    if (failure) {
      return Promise.reject(failure);
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return Promise.reject(new MenuImportRejectedError('SESSION_NOT_FOUND'));
    }
    if (session.status !== 'preparing') {
      return Promise.reject(
        new MenuImportRejectedError('IMPORT_NOT_PREPARING'),
      );
    }
    const menus = this.requireMenus();
    const yesterday = this.find(
      session.foodTruckId,
      addDays(session.sessionDate, -1),
    );
    if (!yesterday) {
      return Promise.resolve([]);
    }
    const imported: Menu[] = [];
    for (const group of groupSnapshots(this.snapshotsOf(yesterday.id))) {
      const current =
        group.menuId === null ? undefined : menus.menus.get(group.menuId);
      if (current && current.foodTruckId === session.foodTruckId) {
        if (!current.isActive) {
          menus.set(current.id, { isActive: true, updatedAt: new Date() });
        }
        imported.push({ ...(menus.menus.get(current.id) as Menu) });
        continue;
      }
      const created = menus.insert({
        foodTruckId: session.foodTruckId,
        name: group.name,
        price: group.price,
      });
      for (const id of group.sessionMenuIds) {
        const snapshot = this.sessionMenus.get(id);
        if (snapshot && snapshot.sessionId === yesterday.id) {
          snapshot.menuId = created.id;
        }
      }
      imported.push({ ...created });
    }
    return Promise.resolve(imported.sort((a, b) => a.id - b.id));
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

  /** 트럭의 메뉴(id 순, 원본 객체) */
  private menusOf(foodTruckId: number): Menu[] {
    return [...this.requireMenus().menus.values()]
      .filter((menu) => menu.foodTruckId === foodTruckId)
      .sort((a, b) => a.id - b.id);
  }

  private requireMenus(): InMemoryMenusRepository {
    if (!this.linkedMenus) {
      throw new Error(
        'InMemorySessionsRepository: DB 함수 흉내에는 linkMenus(menus) 가 필요합니다.',
      );
    }
    return this.linkedMenus;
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
    this.beforeOpenWithSnapshot = null;
    this.openWithSnapshotError = null;
    this.importYesterdayMenusError = null;
  }
}
