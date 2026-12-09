import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type {
  CreateStoreSessionInput,
  SessionLocationPatch,
  SessionMenu,
  SessionMenuSnapshotInput,
  StoreSession,
  StoreSessionStatus,
} from './session.model.js';

const TABLE = 'store_sessions';
const SESSION_MENUS_TABLE = 'session_menus';

/** PostgreSQL unique_violation */
const UNIQUE_VIOLATION = '23505';
/** 마이그레이션에서 이름을 지정한 (food_truck_id, session_date) unique 제약 */
export const SESSION_DATE_UNIQUE_CONSTRAINT =
  'store_sessions_food_truck_id_session_date_key';
/** PostgreSQL foreign_key_violation */
const FOREIGN_KEY_VIOLATION = '23503';
/** `location_id references locations (id)` 의 기본 제약 이름 */
export const SESSION_LOCATION_FK_CONSTRAINT = 'store_sessions_location_id_fkey';

/**
 * `store_sessions` 테이블 행 (snake_case).
 * latitude·longitude 는 numeric(10, 7) 이라 PostgREST 가 문자열로 줄 수도 있다.
 */
export interface StoreSessionRow {
  id: number;
  food_truck_id: number;
  session_date: string;
  status: StoreSessionStatus;
  location_id: number | null;
  location_label: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  open_time: string | null;
  close_time: string | null;
  opened_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** `session_menus` 테이블 행 (snake_case) */
export interface SessionMenuRow {
  id: number;
  session_id: number;
  menu_id: number | null;
  name: string;
  price: number;
  created_at: string;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
  details?: string | null;
}

/**
 * 같은 트럭·같은 날짜의 세션이 이미 있어 생성(INSERT)이 거절됨.
 * 동시 생성 경쟁에서 생긴다. 호출자가 다시 조회한다. DB 오류 원문은 담지 않는다.
 */
export class SessionAlreadyExistsError extends Error {
  constructor() {
    super('이미 오늘의 영업 세션이 있습니다.');
    this.name = 'SessionAlreadyExistsError';
  }
}

/**
 * 위치를 바꾸려는 장소가 없음(확인한 뒤 다른 요청이 지움).
 * 호출자가 404 로 바꾼다. DB 오류 원문은 담지 않는다.
 */
export class SessionLocationNotFoundError extends Error {
  constructor() {
    super('장소를 찾을 수 없습니다.');
    this.name = 'SessionLocationNotFoundError';
  }
}

function toNullableNumber(value: number | string | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function toNullableDate(value: string | null): Date | null {
  return value ? new Date(value) : null;
}

export function toStoreSession(row: StoreSessionRow): StoreSession {
  return {
    id: Number(row.id),
    foodTruckId: Number(row.food_truck_id),
    sessionDate: row.session_date,
    status: row.status,
    locationId: toNullableNumber(row.location_id),
    locationLabel: row.location_label ?? null,
    latitude: toNullableNumber(row.latitude),
    longitude: toNullableNumber(row.longitude),
    openTime: row.open_time ?? null,
    closeTime: row.close_time ?? null,
    openedAt: toNullableDate(row.opened_at),
    closedAt: toNullableDate(row.closed_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function toSessionMenu(row: SessionMenuRow): SessionMenu {
  return {
    id: Number(row.id),
    sessionId: Number(row.session_id),
    menuId: toNullableNumber(row.menu_id),
    name: row.name,
    price: Number(row.price),
    createdAt: new Date(row.created_at),
  };
}

function mentions(error: SupabaseErrorLike, constraint: string): boolean {
  return (
    error.message.includes(constraint) ||
    (error.details ?? '').includes(constraint)
  );
}

/**
 * `store_sessions`·`session_menus` 테이블을 다룬다.
 * Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다.
 */
@Injectable()
export class SessionsRepository {
  private readonly logger = new Logger(SessionsRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /** id 로 세션을 찾는다. 없으면 null. 세션 소유자 확인(SessionOwnershipService)에 쓴다. */
  async findById(id: number): Promise<StoreSession | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) {
      throw this.fail('findById', error);
    }
    return data ? toStoreSession(data as StoreSessionRow) : null;
  }

  /** 트럭의 `date`(KST `YYYY-MM-DD`) 세션. 없으면 null. (트럭·날짜는 unique) */
  async findByFoodTruckAndDate(
    foodTruckId: number,
    date: string,
  ): Promise<StoreSession | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('food_truck_id', foodTruckId)
      .eq('session_date', date)
      .maybeSingle();
    if (error) {
      throw this.fail('findByFoodTruckAndDate', error);
    }
    return data ? toStoreSession(data as StoreSessionRow) : null;
  }

  /**
   * `preparing` 상태의 새 세션을 만든다.
   * 같은 트럭·날짜의 세션이 이미 있으면(23505, 제약 이름으로 판별) SessionAlreadyExistsError.
   */
  async create(input: CreateStoreSessionInput): Promise<StoreSession> {
    const { data, error } = await this.client
      .from(TABLE)
      .insert({
        food_truck_id: input.foodTruckId,
        session_date: input.sessionDate,
        status: 'preparing',
      })
      .select('*')
      .single();
    if (error) {
      if (
        error.code === UNIQUE_VIOLATION &&
        mentions(error, SESSION_DATE_UNIQUE_CONSTRAINT)
      ) {
        this.logger.warn('store_sessions.create: 이미 있는 (트럭, 날짜) 세션');
        throw new SessionAlreadyExistsError();
      }
      throw this.fail('create', error);
    }
    return toStoreSession(data as StoreSessionRow);
  }

  /**
   * 종료(`closed`)되지 않은 세션의 위치·영업 시간을 바꾼다. 바꾼 세션을 돌려주고,
   * 갱신된 행이 없으면(세션이 없거나 그 사이 종료됨) null.
   * `patch.openTime`·`patch.closeTime` 이 undefined 면 그 컬럼은 바꾸지 않는다.
   * 확인 뒤 장소가 지워져 FK(`store_sessions_location_id_fkey`)를 위반하면 SessionLocationNotFoundError.
   */
  async updateLocation(
    sessionId: number,
    patch: SessionLocationPatch,
  ): Promise<StoreSession | null> {
    const values: Record<string, unknown> = {
      location_id: patch.locationId,
      location_label: patch.locationLabel,
      latitude: patch.latitude,
      longitude: patch.longitude,
    };
    if (patch.openTime !== undefined) {
      values.open_time = patch.openTime;
    }
    if (patch.closeTime !== undefined) {
      values.close_time = patch.closeTime;
    }
    const { data, error } = await this.client
      .from(TABLE)
      .update(values)
      .eq('id', sessionId)
      .neq('status', 'closed')
      .select('*');
    if (error) {
      if (
        error.code === FOREIGN_KEY_VIOLATION &&
        mentions(error, SESSION_LOCATION_FK_CONSTRAINT)
      ) {
        this.logger.warn('store_sessions.updateLocation: 장소가 지워짐');
        throw new SessionLocationNotFoundError();
      }
      throw this.fail('updateLocation', error);
    }
    const [row] = (data ?? []) as StoreSessionRow[];
    return row ? toStoreSession(row) : null;
  }

  /**
   * `preparing` 세션을 `open` 으로 바꾸고 `opened_at` 을 남긴다(STORE-SESSION-2).
   * 상태 조건부 UPDATE 라 동시 요청 중 하나만 성공한다. 갱신된 행이 없으면 null.
   */
  async markOpen(
    sessionId: number,
    openedAt: Date,
  ): Promise<StoreSession | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({ status: 'open', opened_at: openedAt.toISOString() })
      .eq('id', sessionId)
      .eq('status', 'preparing')
      .select('*');
    if (error) {
      throw this.fail('markOpen', error);
    }
    const [row] = (data ?? []) as StoreSessionRow[];
    return row ? toStoreSession(row) : null;
  }

  /**
   * 오픈을 되돌린다(`open` → `preparing`, `opened_at = null`). 세션 메뉴 저장이 실패했을 때 쓴다.
   * 그 사이 다른 요청이 상태를 바꿔 갱신된 행이 없으면 null.
   */
  async revertOpen(sessionId: number): Promise<StoreSession | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({ status: 'preparing', opened_at: null })
      .eq('id', sessionId)
      .eq('status', 'open')
      .select('*');
    if (error) {
      throw this.fail('revertOpen', error);
    }
    const [row] = (data ?? []) as StoreSessionRow[];
    return row ? toStoreSession(row) : null;
  }

  /**
   * `open` 세션을 `closed` 로 바꾸고 `closed_at` 을 남긴다(STORE-SESSION-3).
   * 상태 조건부 UPDATE 다. 갱신된 행이 없으면 null.
   */
  async markClosed(
    sessionId: number,
    closedAt: Date,
  ): Promise<StoreSession | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({ status: 'closed', closed_at: closedAt.toISOString() })
      .eq('id', sessionId)
      .eq('status', 'open')
      .select('*');
    if (error) {
      throw this.fail('markClosed', error);
    }
    const [row] = (data ?? []) as StoreSessionRow[];
    return row ? toStoreSession(row) : null;
  }

  /**
   * 세션의 메뉴 스냅샷을 모두 지운다. 오픈 때 새로 저장하기 전에 불러,
   * 이전 오픈 시도에서 남은 행(저장은 됐지만 응답이 실패한 경우)이 두 벌이 되지 않게 한다.
   */
  async deleteSessionMenus(sessionId: number): Promise<void> {
    const { error } = await this.client
      .from(SESSION_MENUS_TABLE)
      .delete()
      .eq('session_id', sessionId);
    if (error) {
      throw this.fail('deleteSessionMenus', error, SESSION_MENUS_TABLE);
    }
  }

  /**
   * 세션 메뉴 스냅샷을 한 번의 INSERT(한 문장이라 전부 들어가거나 하나도 안 들어감)로 저장한다.
   * 저장한 행을 id 오름차순으로 돌려준다.
   */
  async insertSessionMenus(
    sessionId: number,
    menus: SessionMenuSnapshotInput[],
  ): Promise<SessionMenu[]> {
    const { data, error } = await this.client
      .from(SESSION_MENUS_TABLE)
      .insert(
        menus.map((menu) => ({
          session_id: sessionId,
          menu_id: menu.menuId,
          name: menu.name,
          price: menu.price,
        })),
      )
      .select('*');
    if (error) {
      throw this.fail('insertSessionMenus', error, SESSION_MENUS_TABLE);
    }
    return ((data ?? []) as SessionMenuRow[])
      .map(toSessionMenu)
      .sort((a, b) => a.id - b.id);
  }

  /**
   * 세션 메뉴 스냅샷 여러 행의 `menu_id` 를 `menuId` 로 바꾼다(MENU-5).
   * 원본이 지워진 스냅샷을 어제 메뉴 가져오기로 새로 만든 메뉴에 다시 이어, 다음 호출에서 또 만들지 않게 한다.
   * `sessionId` 의 행만 바꾼다. 바뀐 행 수를 돌려준다. `sessionMenuIds` 가 비면 0.
   */
  async linkSessionMenus(
    sessionId: number,
    sessionMenuIds: number[],
    menuId: number,
  ): Promise<number> {
    if (sessionMenuIds.length === 0) {
      return 0;
    }
    const { data, error } = await this.client
      .from(SESSION_MENUS_TABLE)
      .update({ menu_id: menuId })
      .eq('session_id', sessionId)
      .in('id', sessionMenuIds)
      .select('id');
    if (error) {
      throw this.fail('linkSessionMenus', error, SESSION_MENUS_TABLE);
    }
    return (data ?? []).length;
  }

  /** 세션 메뉴 스냅샷 목록. id 오름차순. 없으면 빈 배열. */
  async listSessionMenus(sessionId: number): Promise<SessionMenu[]> {
    const { data, error } = await this.client
      .from(SESSION_MENUS_TABLE)
      .select('*')
      .eq('session_id', sessionId)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('listSessionMenus', error, SESSION_MENUS_TABLE);
    }
    return ((data ?? []) as SessionMenuRow[]).map(toSessionMenu);
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
    table: string = TABLE,
  ): InternalServerErrorException {
    this.logger.error(
      `${table}.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
