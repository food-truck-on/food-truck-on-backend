import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { CreateLocationInput, Location } from './location.model.js';

const TABLE = 'locations';

/**
 * `locations` 테이블 행 (snake_case).
 * latitude·longitude 는 numeric(10, 7) 이라 PostgREST 가 문자열로 줄 수도 있다.
 */
export interface LocationRow {
  id: number;
  food_truck_id: number;
  name: string;
  address: string;
  latitude: number | string;
  longitude: number | string;
  /**
   * 마이그레이션 적용 전 DB 에서는 없을 수 있어 선택으로 둔다(없으면 false).
   * 한계: 그 상태에서 목록(LOCATION-1)은 모두 false 로 보이지만,
   * 고정 변경(LOCATION-5)은 컬럼이 없어 Supabase 오류 → 500 이 난다. 마이그레이션을 먼저 적용할 것.
   */
  is_favorite?: boolean | null;
  created_at: string;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

export function toLocation(row: LocationRow): Location {
  return {
    id: Number(row.id),
    foodTruckId: Number(row.food_truck_id),
    name: row.name,
    address: row.address,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    isFavorite: row.is_favorite ?? false,
    createdAt: new Date(row.created_at),
  };
}

/** `locations` 테이블만 다룬다. Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다. */
@Injectable()
export class LocationsRepository {
  private readonly logger = new Logger(LocationsRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /** 트럭의 장소 목록. 등록 순(id 오름차순). 없으면 빈 배열. */
  async findByFoodTruck(foodTruckId: number): Promise<Location[]> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('food_truck_id', foodTruckId)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('findByFoodTruck', error);
    }
    return ((data ?? []) as LocationRow[]).map(toLocation);
  }

  /**
   * 트럭의 장소 하나. 없으면(없는 id 이거나 다른 트럭의 장소) null.
   * 영업 세션 위치 설정(LOCATION-4)이 `location_id` 가 그 트럭의 장소인지 확인하는 데 쓴다.
   */
  async findInFoodTruck(
    foodTruckId: number,
    locationId: number,
  ): Promise<Location | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('id', locationId)
      .eq('food_truck_id', foodTruckId)
      .maybeSingle();
    if (error) {
      throw this.fail('findInFoodTruck', error);
    }
    return data ? toLocation(data as LocationRow) : null;
  }

  async create(input: CreateLocationInput): Promise<Location> {
    const { data, error } = await this.client
      .from(TABLE)
      .insert({
        food_truck_id: input.foodTruckId,
        name: input.name,
        address: input.address,
        latitude: input.latitude,
        longitude: input.longitude,
      })
      .select('*')
      .single();
    if (error) {
      throw this.fail('create', error);
    }
    return toLocation(data as LocationRow);
  }

  /**
   * 트럭의 장소 하나를 지운다. 지운 행이 있으면 true, 없으면(없는 id 이거나 다른 트럭의 장소) false.
   * 이 장소를 쓰던 영업 세션은 FK(on delete set null)로 location_id 만 null 이 된다.
   */
  async deleteInFoodTruck(
    foodTruckId: number,
    locationId: number,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from(TABLE)
      .delete()
      .eq('id', locationId)
      .eq('food_truck_id', foodTruckId)
      .select('id');
    if (error) {
      throw this.fail('deleteInFoodTruck', error);
    }
    return (data ?? []).length > 0;
  }

  /**
   * 트럭의 장소 하나의 고정(별) 여부를 바꾸고 바뀐 행을 돌려준다(LOCATION-5).
   * 같은 값이어도 그대로 덮어쓴다(멱등). 행이 없으면(없는 id 이거나 다른 트럭의 장소) null.
   */
  async setFavorite(
    foodTruckId: number,
    locationId: number,
    isFavorite: boolean,
  ): Promise<Location | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({ is_favorite: isFavorite })
      .eq('id', locationId)
      .eq('food_truck_id', foodTruckId)
      .select('*');
    if (error) {
      throw this.fail('setFavorite', error);
    }
    const [updated] = (data ?? []) as LocationRow[];
    return updated ? toLocation(updated) : null;
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `${TABLE}.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
