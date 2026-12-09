import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BoundingBox } from '../common/geo/distance.js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { StoreSessionStatus } from '../food-trucks/food-truck.model.js';
import {
  NEARBY_SESSION_STATUSES,
  type CustomerFoodTruck,
  type CustomerMenu,
  type CustomerSessionMenu,
  type CustomerTodaySession,
  type MenuSoldOutDate,
  type NearbySessionCandidate,
  type NearbySessionStatus,
} from './customer.model.js';

const SESSIONS_TABLE = 'store_sessions';
const FOOD_TRUCKS_TABLE = 'food_trucks';
const MENUS_TABLE = 'menus';
const SESSION_MENUS_TABLE = 'session_menus';

/** CUSTOMER-2 에서 읽는 컬럼. 사장님 정보(owner_id)·내부 날짜는 읽지 않는다. */
export const DETAIL_FOOD_TRUCK_COLUMNS = 'id, name, description';
export const DETAIL_SESSION_COLUMNS =
  'id, status, location_label, latitude, longitude, open_time, close_time';
export const DETAIL_MENU_COLUMNS = 'id, name, price, sold_out_date';
export const DETAIL_SESSION_MENU_COLUMNS = 'id, menu_id, name, price';
export const MENU_SOLD_OUT_COLUMNS = 'id, sold_out_date';

/**
 * 주변 목록 DB 후보(검색 상자 안 세션)의 최대 개수. 거리로 거르기 전 단계라 응답 상한(200)보다 넉넉히 잡는다.
 * 넘으면 일부 후보가 빠질 수 있어 경고 로그를 남긴다.
 * 넘침 확인용으로 한 개 더(limit 1000) 받는데, Supabase PostgREST 기본 max_rows 가 1000 이라 그보다 크게 받으면 잘려 경고가 안 나므로 999 로 둔다.
 */
export const NEARBY_MAX_CANDIDATES = 999;

/** 세션 컬럼 + 트럭 임베드(`store_sessions.food_truck_id → food_trucks.id`, 다대일이라 객체 하나) */
export const NEARBY_CANDIDATE_COLUMNS =
  'food_truck_id, status, location_label, latitude, longitude, open_time, close_time, food_trucks(id, share_slug, name)';

interface EmbeddedFoodTruckRow {
  id: number;
  share_slug: string;
  name: string;
}

/**
 * 주변 목록 후보 조회 행. latitude·longitude 는 numeric(10, 7) 이라 PostgREST 가 문자열로 줄 수도 있다.
 * 다대일 임베드는 객체(또는 null)지만, 타입 추론 차이로 배열로 올 때도 받아 준다.
 */
export interface NearbyCandidateRow {
  food_truck_id: number;
  status: NearbySessionStatus;
  location_label: string | null;
  latitude: number | string;
  longitude: number | string;
  open_time: string | null;
  close_time: string | null;
  food_trucks: EmbeddedFoodTruckRow | EmbeddedFoodTruckRow[] | null;
}

interface DetailFoodTruckRow {
  id: number;
  name: string;
  description: string | null;
}

/** latitude·longitude 는 numeric(10, 7) 이라 PostgREST 가 문자열로 줄 수도 있다. */
export interface DetailSessionRow {
  id: number;
  status: StoreSessionStatus;
  location_label: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  open_time: string | null;
  close_time: string | null;
}

interface DetailMenuRow {
  id: number;
  name: string;
  price: number;
  sold_out_date: string | null;
}

interface DetailSessionMenuRow {
  id: number;
  menu_id: number | null;
  name: string;
  price: number;
}

interface MenuSoldOutRow {
  id: number;
  sold_out_date: string | null;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

function toNullableNumber(value: number | string | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function toCustomerTodaySession(
  row: DetailSessionRow,
): CustomerTodaySession {
  return {
    id: Number(row.id),
    status: row.status,
    locationLabel: row.location_label ?? null,
    latitude: toNullableNumber(row.latitude),
    longitude: toNullableNumber(row.longitude),
    openTime: row.open_time ?? null,
    closeTime: row.close_time ?? null,
  };
}

export function toNearbySessionCandidate(
  row: NearbyCandidateRow,
): NearbySessionCandidate {
  const embedded = Array.isArray(row.food_trucks)
    ? (row.food_trucks[0] ?? null)
    : (row.food_trucks ?? null);
  return {
    foodTruckId: Number(row.food_truck_id),
    status: row.status,
    locationLabel: row.location_label ?? null,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    openTime: row.open_time ?? null,
    closeTime: row.close_time ?? null,
    foodTruck: embedded
      ? {
          id: Number(embedded.id),
          shareSlug: embedded.share_slug,
          name: embedded.name,
        }
      : null,
  };
}

/**
 * 손님 화면(인증 없음) 전용 조회. 여러 테이블을 읽기만 한다.
 * Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다.
 */
@Injectable()
export class CustomerRepository {
  private readonly logger = new Logger(CustomerRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /**
   * CUSTOMER-1 후보. `date`(KST `YYYY-MM-DD`) 세션 중 `preparing`·`open` 이고 좌표가 있으며
   * `box` 안에 있는 것을 트럭 정보와 함께 돌려준다(id 오름차순). 반경 거리는 호출자가 다시 거른다.
   * 최대 `NEARBY_MAX_CANDIDATES` 개. 넘으면 경고 로그를 남기고 자른다(한 개 더 받아 넘침을 안다).
   * 이때 잘린 후보는 거리와 관계없이(id 순) 빠지므로, 상한은 응답 상한보다 크게 둔다.
   */
  async findTodayCandidates(
    date: string,
    box: BoundingBox,
  ): Promise<NearbySessionCandidate[]> {
    let query = this.client
      .from(SESSIONS_TABLE)
      .select(NEARBY_CANDIDATE_COLUMNS)
      .eq('session_date', date)
      .in('status', [...NEARBY_SESSION_STATUSES])
      .not('latitude', 'is', null)
      .not('longitude', 'is', null)
      .gte('latitude', box.minLatitude)
      .lte('latitude', box.maxLatitude);
    if (box.longitude) {
      query = query
        .gte('longitude', box.longitude.min)
        .lte('longitude', box.longitude.max);
    }
    const { data, error } = await query
      .order('id', { ascending: true })
      .limit(NEARBY_MAX_CANDIDATES + 1);
    if (error) {
      throw this.fail('findTodayCandidates', error);
    }
    const rows = (data ?? []) as unknown as NearbyCandidateRow[];
    if (rows.length > NEARBY_MAX_CANDIDATES) {
      this.logger.warn(
        `${SESSIONS_TABLE}.findTodayCandidates: 검색 상자 안 후보가 ${NEARBY_MAX_CANDIDATES}개를 넘어 일부가 빠짐 (date=${date})`,
      );
    }
    return rows.slice(0, NEARBY_MAX_CANDIDATES).map(toNearbySessionCandidate);
  }

  /** CUSTOMER-2. 공유 슬러그(unique)로 트럭을 찾는다. 없으면 null. id·이름·소개글만 읽는다. */
  async findFoodTruckByShareSlug(
    shareSlug: string,
  ): Promise<CustomerFoodTruck | null> {
    const { data, error } = await this.client
      .from(FOOD_TRUCKS_TABLE)
      .select(DETAIL_FOOD_TRUCK_COLUMNS)
      .eq('share_slug', shareSlug)
      .maybeSingle();
    if (error) {
      throw this.fail('findFoodTruckByShareSlug', error, FOOD_TRUCKS_TABLE);
    }
    if (!data) {
      return null;
    }
    const row = data as unknown as DetailFoodTruckRow;
    return {
      id: Number(row.id),
      name: row.name,
      description: row.description ?? null,
    };
  }

  /** CUSTOMER-2. 트럭의 `date`(KST `YYYY-MM-DD`) 세션(상태 무관). 없으면 null. (트럭·날짜는 unique) */
  async findTodaySession(
    foodTruckId: number,
    date: string,
  ): Promise<CustomerTodaySession | null> {
    const { data, error } = await this.client
      .from(SESSIONS_TABLE)
      .select(DETAIL_SESSION_COLUMNS)
      .eq('food_truck_id', foodTruckId)
      .eq('session_date', date)
      .maybeSingle();
    if (error) {
      throw this.fail('findTodaySession', error, SESSIONS_TABLE);
    }
    return data
      ? toCustomerTodaySession(data as unknown as DetailSessionRow)
      : null;
  }

  /** CUSTOMER-2. 트럭의 판매 중(`is_active = true`) 메뉴. id 오름차순. 없으면 빈 배열. */
  async findActiveMenus(foodTruckId: number): Promise<CustomerMenu[]> {
    const { data, error } = await this.client
      .from(MENUS_TABLE)
      .select(DETAIL_MENU_COLUMNS)
      .eq('food_truck_id', foodTruckId)
      .eq('is_active', true)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('findActiveMenus', error, MENUS_TABLE);
    }
    return ((data ?? []) as unknown as DetailMenuRow[]).map((row) => ({
      id: Number(row.id),
      name: row.name,
      price: Number(row.price),
      soldOutDate: row.sold_out_date ?? null,
    }));
  }

  /** CUSTOMER-2. 세션 메뉴 스냅샷. id 오름차순. 없으면 빈 배열. */
  async findSessionMenus(sessionId: number): Promise<CustomerSessionMenu[]> {
    const { data, error } = await this.client
      .from(SESSION_MENUS_TABLE)
      .select(DETAIL_SESSION_MENU_COLUMNS)
      .eq('session_id', sessionId)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('findSessionMenus', error, SESSION_MENUS_TABLE);
    }
    return ((data ?? []) as unknown as DetailSessionMenuRow[]).map((row) => ({
      id: Number(row.id),
      menuId: toNullableNumber(row.menu_id),
      name: row.name,
      price: Number(row.price),
    }));
  }

  /**
   * CUSTOMER-2. 트럭의 메뉴 중 `menuIds` 의 품절 날짜를 한 번에(in) 읽는다.
   * 없는(지워진) id 는 빠진다. `menuIds` 가 비면 조회하지 않고 빈 배열.
   */
  async findMenuSoldOutDates(
    foodTruckId: number,
    menuIds: number[],
  ): Promise<MenuSoldOutDate[]> {
    if (menuIds.length === 0) {
      return [];
    }
    const { data, error } = await this.client
      .from(MENUS_TABLE)
      .select(MENU_SOLD_OUT_COLUMNS)
      .eq('food_truck_id', foodTruckId)
      .in('id', menuIds);
    if (error) {
      throw this.fail('findMenuSoldOutDates', error, MENUS_TABLE);
    }
    return ((data ?? []) as unknown as MenuSoldOutRow[]).map((row) => ({
      id: Number(row.id),
      soldOutDate: row.sold_out_date ?? null,
    }));
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
    table: string = SESSIONS_TABLE,
  ): InternalServerErrorException {
    this.logger.error(
      `${table}.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
