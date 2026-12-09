import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type {
  CreateFoodTruckInput,
  FoodTruck,
  StoreSessionStatus,
  TodaySessionSummary,
  UpdateFoodTruckInput,
} from './food-truck.model.js';

const TABLE = 'food_trucks';
const SESSIONS_TABLE = 'store_sessions';
const MENUS_TABLE = 'menus';
/** 오늘 세션 요약 조회 컬럼. 세션 메뉴 스냅샷 개수는 임베드 집계로 함께 가져온다. */
const TODAY_SESSION_COLUMNS = 'status, location_label, session_menus(count)';

/** `food_trucks` 테이블 행 (snake_case) */
export interface FoodTruckRow {
  id: number;
  owner_id: number;
  name: string;
  /** 소개글. 없으면 null (20261210000000 마이그레이션) */
  description: string | null;
  share_slug: string;
  created_at: string;
  updated_at: string;
}

/** `store_sessions` 요약 조회 결과 행. `session_menus(count)` 는 `[{ count }]` 로 온다. */
export interface TodaySessionRow {
  status: StoreSessionStatus;
  location_label: string | null;
  session_menus: { count: number | string }[] | null;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
  details?: string | null;
}

/** PostgreSQL unique_violation */
const UNIQUE_VIOLATION = '23505';
/** 마이그레이션에서 이름을 지정한 unique 제약 */
export const OWNER_UNIQUE_CONSTRAINT = 'food_trucks_owner_id_key';
export const SHARE_SLUG_UNIQUE_CONSTRAINT = 'food_trucks_share_slug_key';

/**
 * 같은 사장님의 푸드트럭이 이미 있어 등록(INSERT)이 거절됨.
 * 동시 등록 경쟁에서 생긴다. DB 오류 원문은 담지 않는다.
 */
export class FoodTruckAlreadyExistsError extends Error {
  constructor() {
    super('이미 등록된 푸드트럭이 있습니다.');
    this.name = 'FoodTruckAlreadyExistsError';
  }
}

/** 같은 share_slug 가 이미 있어 등록(INSERT)이 거절됨. 호출자가 새 slug 로 다시 시도한다. */
export class ShareSlugTakenError extends Error {
  constructor() {
    super('이미 사용 중인 공유 슬러그입니다.');
    this.name = 'ShareSlugTakenError';
  }
}

export function toFoodTruck(row: FoodTruckRow): FoodTruck {
  return {
    id: Number(row.id),
    ownerId: Number(row.owner_id),
    name: row.name,
    description: row.description ?? null,
    shareSlug: row.share_slug,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** 숫자로 바꿀 수 없거나 음수인 개수는 0 으로 본다. */
function toCount(value: unknown): number {
  const count = Number(value ?? 0);
  return Number.isFinite(count) && count >= 0 ? count : 0;
}

/** 요약 행을 바꾼다. `menuCount` 는 세션 메뉴 스냅샷 개수다(준비 중 세션은 호출자가 바꾼다). */
export function toTodaySessionSummary(
  row: TodaySessionRow,
): TodaySessionSummary {
  return {
    status: row.status,
    locationLabel: row.location_label ?? null,
    menuCount: toCount(row.session_menus?.[0]?.count),
  };
}

function mentions(error: SupabaseErrorLike, constraint: string): boolean {
  return (
    error.message.includes(constraint) ||
    (error.details ?? '').includes(constraint)
  );
}

/** `food_trucks` 테이블만 다룬다. Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다. */
@Injectable()
export class FoodTrucksRepository {
  private readonly logger = new Logger(FoodTrucksRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /** id 로 트럭을 찾는다. 없으면 null. 소유자 확인(FoodTruckOwnershipService)에 쓴다. */
  async findById(id: number): Promise<FoodTruck | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) {
      throw this.fail('findById', error);
    }
    return data ? toFoodTruck(data as FoodTruckRow) : null;
  }

  async findByOwnerId(ownerId: number): Promise<FoodTruck | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('owner_id', ownerId)
      .maybeSingle();
    if (error) {
      throw this.fail('findByOwnerId', error);
    }
    return data ? toFoodTruck(data as FoodTruckRow) : null;
  }

  /**
   * 트럭의 `date`(KST `YYYY-MM-DD`) 영업 세션 요약. 세션이 없으면 null.
   * 메뉴 수는 STORE-SESSION-1 과 같은 규칙이다.
   * - `preparing`: 트럭의 판매 중(`is_active = true`) 메뉴 수 (`menus` 를 한 번 더 센다)
   * - `open`·`closed`: 세션 메뉴 스냅샷(`session_menus`) 수 (세션 조회와 한 번에 가져온다)
   *
   * `menus` 테이블을 직접 세는 이유: MenusModule 이 FoodTrucksModule 을 import 하므로
   * 여기서 MenusRepository 를 쓰면 모듈이 서로를 참조하게 된다.
   */
  async findTodaySession(
    foodTruckId: number,
    date: string,
  ): Promise<TodaySessionSummary | null> {
    const { data, error } = await this.client
      .from(SESSIONS_TABLE)
      .select(TODAY_SESSION_COLUMNS)
      .eq('food_truck_id', foodTruckId)
      .eq('session_date', date)
      .maybeSingle();
    if (error) {
      throw this.fail('findTodaySession', error);
    }
    if (!data) {
      return null;
    }
    const summary = toTodaySessionSummary(data as unknown as TodaySessionRow);
    if (summary.status !== 'preparing') {
      return summary;
    }
    return {
      ...summary,
      menuCount: await this.countActiveMenus(foodTruckId),
    };
  }

  /** 트럭의 판매 중 메뉴 수. 행은 가져오지 않고 개수만 센다. */
  private async countActiveMenus(foodTruckId: number): Promise<number> {
    const { count, error } = await this.client
      .from(MENUS_TABLE)
      .select('id', { count: 'exact', head: true })
      .eq('food_truck_id', foodTruckId)
      .eq('is_active', true);
    if (error) {
      throw this.fail('countActiveMenus', error);
    }
    return toCount(count);
  }

  /**
   * 푸드트럭을 만든다.
   * - 같은 사장님의 트럭이 이미 있으면 FoodTruckAlreadyExistsError.
   * - 같은 share_slug 가 이미 있으면 ShareSlugTakenError.
   */
  async create(input: CreateFoodTruckInput): Promise<FoodTruck> {
    const { data, error } = await this.client
      .from(TABLE)
      .insert({
        owner_id: input.ownerId,
        name: input.name,
        description: input.description ?? null,
        share_slug: input.shareSlug,
      })
      .select('*')
      .single();
    if (error) {
      if (error.code === UNIQUE_VIOLATION) {
        if (mentions(error, OWNER_UNIQUE_CONSTRAINT)) {
          this.logger.warn('food_trucks.create: 이미 트럭이 있는 owner_id');
          throw new FoodTruckAlreadyExistsError();
        }
        if (mentions(error, SHARE_SLUG_UNIQUE_CONSTRAINT)) {
          this.logger.warn('food_trucks.create: 이미 있는 share_slug');
          throw new ShareSlugTakenError();
        }
      }
      throw this.fail('create', error);
    }
    return toFoodTruck(data as FoodTruckRow);
  }

  /**
   * 이름·소개글을 바꾼다(FOOD-TRUCK-3). share_slug·owner_id 는 바꾸지 않는다.
   * 바꾼 트럭을 돌려주고, 트럭이 없으면(소유자 확인 뒤 지워짐) null.
   */
  async update(
    id: number,
    input: UpdateFoodTruckInput,
  ): Promise<FoodTruck | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({ name: input.name, description: input.description })
      .eq('id', id)
      .select('*');
    if (error) {
      throw this.fail('update', error);
    }
    const [row] = (data ?? []) as FoodTruckRow[];
    return row ? toFoodTruck(row) : null;
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `food_trucks.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
