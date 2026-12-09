import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { Menu } from '../menus/menu.model.js';
import { toMenu, type MenuRow } from '../menus/menus.repository.js';
import type {
  CreateStoreSessionInput,
  SessionLocationPatch,
  SessionMenu,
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
/** PostgreSQL raise_exception. DB 함수가 `raise exception using message = '<토큰>'` 으로 거절할 때의 코드 */
const RAISE_EXCEPTION = 'P0001';

/** 오픈 DB 함수(`supabase/migrations/20261209000000_create_session_rpc_functions.sql`) 이름 */
export const OPEN_SESSION_RPC = 'open_store_session';
/** 어제 메뉴 가져오기 DB 함수 이름 */
export const IMPORT_YESTERDAY_MENUS_RPC = 'import_yesterday_menus';

/** `open_store_session` 이 조건 불일치로 거절할 때의 토큰 */
export const SESSION_OPEN_REJECTIONS = [
  'SESSION_NOT_FOUND',
  'SESSION_NOT_PREPARING',
  'SESSION_MENU_REQUIRED',
] as const;
export type SessionOpenRejection = (typeof SESSION_OPEN_REJECTIONS)[number];

/** `import_yesterday_menus` 가 조건 불일치로 거절할 때의 토큰 */
export const MENU_IMPORT_REJECTIONS = [
  'SESSION_NOT_FOUND',
  'IMPORT_NOT_PREPARING',
] as const;
export type MenuImportRejection = (typeof MENU_IMPORT_REJECTIONS)[number];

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

/**
 * 오픈 DB 함수가 조건 불일치로 거절함(세션 없음·preparing 아님·판매 중 메뉴 없음).
 * 서버가 미리 확인한 뒤 다른 요청이 상태를 바꾼 경쟁에서 생긴다. 호출자가 404·409 로 바꾼다.
 * DB 오류 원문은 담지 않는다(토큰만).
 */
export class SessionOpenRejectedError extends Error {
  constructor(readonly reason: SessionOpenRejection) {
    super(`영업 세션을 오픈할 수 없습니다: ${reason}`);
    this.name = 'SessionOpenRejectedError';
  }
}

/**
 * 어제 메뉴 가져오기 DB 함수가 조건 불일치로 거절함(세션 없음·preparing 아님).
 * 호출자가 404·409 로 바꾼다. DB 오류 원문은 담지 않는다(토큰만).
 */
export class MenuImportRejectedError extends Error {
  constructor(readonly reason: MenuImportRejection) {
    super(`어제 메뉴를 가져올 수 없습니다: ${reason}`);
    this.name = 'MenuImportRejectedError';
  }
}

/** DB 함수의 거절(P0001)이면 메시지 토큰, 아니거나 `allowed` 에 없는 토큰이면 null */
function rejectionToken<T extends string>(
  error: SupabaseErrorLike,
  allowed: readonly T[],
): T | null {
  if (error.code !== RAISE_EXCEPTION) {
    return null;
  }
  return (allowed as readonly string[]).includes(error.message)
    ? (error.message as T)
    : null;
}

/** RPC 결과(setof 는 배열, 드물게 단일 객체)를 행 배열로 맞춘다. */
function rowsOf<T>(data: unknown): T[] {
  if (Array.isArray(data)) {
    return data as T[];
  }
  return data ? [data as T] : [];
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
   * STORE-SESSION-2. DB 함수 `open_store_session` 한 번(= 트랜잭션 하나)으로
   * `preparing` 세션을 `open`·`opened_at` 으로 바꾸고, 기존 스냅샷을 지운 뒤 판매 중 메뉴를 스냅샷으로 저장한다.
   * 함수가 세션 행을 잠가 같은 세션의 오픈·가져오기는 직렬화된다. 갱신된 세션을 돌려준다.
   * 조건 불일치(P0001 + 토큰)면 SessionOpenRejectedError, 그 밖 오류는 원문을 로그로만 남기고 500.
   */
  async openWithSnapshot(
    sessionId: number,
    openedAt: Date,
  ): Promise<StoreSession> {
    const { data, error } = await this.client.rpc(OPEN_SESSION_RPC, {
      p_session_id: sessionId,
      p_opened_at: openedAt.toISOString(),
    });
    if (error) {
      const reason = rejectionToken(error, SESSION_OPEN_REJECTIONS);
      if (reason) {
        this.logger.warn(`${OPEN_SESSION_RPC}: 거절됨 (${reason})`);
        throw new SessionOpenRejectedError(reason);
      }
      throw this.fail('openWithSnapshot', error, OPEN_SESSION_RPC);
    }
    const [row] = rowsOf<StoreSessionRow>(data);
    if (!row) {
      throw this.fail(
        'openWithSnapshot',
        { message: '갱신된 세션 행이 없음' },
        OPEN_SESSION_RPC,
      );
    }
    return toStoreSession(row);
  }

  /**
   * MENU-5. DB 함수 `import_yesterday_menus` 한 번(= 트랜잭션 하나)으로 어제 스냅샷의 메뉴를
   * 되살리거나 새로 만들고(새로 만들면 어제 스냅샷을 잇는다), 처리한 메뉴를 id 오름차순으로 돌려준다.
   * 어제 세션·스냅샷이 없으면 빈 배열. 다시 불러도 같은 결과다(멱등).
   * 조건 불일치(P0001 + 토큰)면 MenuImportRejectedError, 그 밖 오류는 원문을 로그로만 남기고 500.
   */
  async importYesterdayMenus(sessionId: number): Promise<Menu[]> {
    const { data, error } = await this.client.rpc(IMPORT_YESTERDAY_MENUS_RPC, {
      p_session_id: sessionId,
    });
    if (error) {
      const reason = rejectionToken(error, MENU_IMPORT_REJECTIONS);
      if (reason) {
        this.logger.warn(`${IMPORT_YESTERDAY_MENUS_RPC}: 거절됨 (${reason})`);
        throw new MenuImportRejectedError(reason);
      }
      throw this.fail(
        'importYesterdayMenus',
        error,
        IMPORT_YESTERDAY_MENUS_RPC,
      );
    }
    return rowsOf<MenuRow>(data)
      .map(toMenu)
      .sort((a, b) => a.id - b.id);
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
