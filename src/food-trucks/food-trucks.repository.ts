import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { CreateFoodTruckInput, FoodTruck } from './food-truck.model.js';

const TABLE = 'food_trucks';

/** `food_trucks` 테이블 행 (snake_case) */
export interface FoodTruckRow {
  id: number;
  owner_id: number;
  name: string;
  share_slug: string;
  created_at: string;
  updated_at: string;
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
    shareSlug: row.share_slug,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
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
