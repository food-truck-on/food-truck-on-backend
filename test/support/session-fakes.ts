import type {
  CreateStoreSessionInput,
  SessionMenu,
  StoreSession,
} from '../../src/sessions/session.model.js';
import { SessionAlreadyExistsError } from '../../src/sessions/sessions.repository.js';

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
  }
}
