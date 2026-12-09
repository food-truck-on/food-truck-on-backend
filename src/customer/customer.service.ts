import { Injectable, Logger } from '@nestjs/common';
import { boundingBox, haversineDistanceM } from '../common/geo/distance.js';
import { todayKst } from '../common/time/kst.js';
import { toHourMinute } from '../common/time/time-of-day.js';
import type { NearbySessionStatus } from './customer.model.js';
import { CustomerRepository } from './customer.repository.js';

/** 주변 목록 응답 `food_trucks` 의 최대 항목 수(가까운 순) */
export const NEARBY_MAX_RESULTS = 200;

/**
 * 반경 경계 비교의 허용 오차(m). 정확히 radius 떨어진 점이 부동소수 오차로 빠지지 않게 한다.
 * 경계 상자 여유(약 0.1m)보다 훨씬 작아 상자 조회가 이 범위의 점을 놓치지 않는다.
 */
const RADIUS_EPSILON_M = 1e-6;

export interface NearbyQuery {
  lat: number;
  lng: number;
  /** 반경(m) */
  radius: number;
}

/** CUSTOMER-1 목록 항목. 사장님 정보·세션 id 는 담지 않는다. */
export interface NearbyFoodTruckView {
  /** 푸드트럭 id */
  id: number;
  shareSlug: string;
  name: string;
  status: NearbySessionStatus;
  locationLabel: string | null;
  /** `HH:mm` 또는 null */
  openTime: string | null;
  closeTime: string | null;
  /** 반올림한 거리(m) */
  distanceM: number;
  latitude: number;
  longitude: number;
}

export interface NearbyFoodTrucksView {
  total: number;
  openCount: number;
  foodTrucks: NearbyFoodTruckView[];
}

/** 손님 화면(CUSTOMER-*). 인증 없이 공개된 정보만 돌려준다. */
@Injectable()
export class CustomerService {
  private readonly logger = new Logger(CustomerService.name);

  constructor(private readonly customer: CustomerRepository) {}

  /**
   * CUSTOMER-1. 오늘(KST) `preparing`·`open` 이고 좌표가 있는 세션 중
   * 요청 위치에서 `radius`(m) 안(경계 포함, 하버사인 거리)의 트럭.
   * 경계 상자로 DB 후보를 고른 뒤 거리로 다시 거른다.
   * 정렬: 거리 오름차순, 같으면 트럭 id 오름차순. `foodTrucks` 는 가까운 `NEARBY_MAX_RESULTS` 개까지만 담고,
   * `total`·`openCount` 는 자르기 전 반경 안 전체 기준으로 센다.
   * `now` 는 오늘 날짜(KST) 계산에 쓰는 현재 시각이다(테스트에서 고정한다).
   */
  async findNearby(
    query: NearbyQuery,
    now: Date = new Date(),
  ): Promise<NearbyFoodTrucksView> {
    const center = { latitude: query.lat, longitude: query.lng };
    const candidates = await this.customer.findTodayCandidates(
      todayKst(now),
      boundingBox(center, query.radius),
    );

    const foodTrucks: NearbyFoodTruckView[] = [];
    for (const candidate of candidates) {
      if (!candidate.foodTruck) {
        // FK 가 있어 정상이라면 생기지 않는다. 응답을 깨지 않도록 건너뛴다.
        this.logger.warn(
          `주변 목록: 세션의 푸드트럭 정보가 없어 건너뜀 (food_truck_id=${candidate.foodTruckId})`,
        );
        continue;
      }
      const distance = haversineDistanceM(center, candidate);
      if (distance > query.radius + RADIUS_EPSILON_M) {
        continue;
      }
      foodTrucks.push({
        id: candidate.foodTruck.id,
        shareSlug: candidate.foodTruck.shareSlug,
        name: candidate.foodTruck.name,
        status: candidate.status,
        locationLabel: candidate.locationLabel,
        openTime: toHourMinute(candidate.openTime),
        closeTime: toHourMinute(candidate.closeTime),
        distanceM: Math.round(distance),
        latitude: candidate.latitude,
        longitude: candidate.longitude,
      });
    }

    foodTrucks.sort((a, b) => a.distanceM - b.distanceM || a.id - b.id);
    return {
      total: foodTrucks.length,
      openCount: foodTrucks.filter((truck) => truck.status === 'open').length,
      foodTrucks: foodTrucks.slice(0, NEARBY_MAX_RESULTS),
    };
  }
}
