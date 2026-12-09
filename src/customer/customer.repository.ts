import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BoundingBox } from '../common/geo/distance.js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import {
  NEARBY_SESSION_STATUSES,
  type NearbySessionCandidate,
  type NearbySessionStatus,
} from './customer.model.js';

const SESSIONS_TABLE = 'store_sessions';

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

interface SupabaseErrorLike {
  message: string;
  code?: string;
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

  private fail(
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `${SESSIONS_TABLE}.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
