import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  boundingBox,
  haversineDistanceM,
  type GeoPoint,
} from '../common/geo/distance.js';
import { todayKst } from '../common/time/kst.js';
import { toHourMinute } from '../common/time/time-of-day.js';
import { FOOD_TRUCK_NOT_FOUND_MESSAGE } from '../food-trucks/food-truck-ownership.service.js';
import type { StoreSessionStatus } from '../food-trucks/food-truck.model.js';
import { isSoldOutToday } from '../menus/menus.service.js';
import type {
  CustomerTodaySession,
  NearbySessionStatus,
} from './customer.model.js';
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

/**
 * 공유 슬러그로 받을 수 있는 형식. 서버가 만드는 슬러그(소문자+숫자 10자)와 시드(`seed-{키}`)를 모두 담는다.
 * 형식이 다르면 DB 를 조회하지 않고, 없는 슬러그와 같은 404 로 답한다(존재 여부를 흘리지 않음).
 */
export const SHARE_SLUG_PATTERN = /^[a-z0-9-]{1,64}$/;

/** CUSTOMER-2 메뉴 한 줄 */
export interface FoodTruckDetailMenuView {
  /** 세션이 없거나 preparing 이면 메뉴 id, open·closed 면 세션 메뉴(스냅샷) id */
  id: number;
  name: string;
  price: number;
  isSoldOut: boolean;
}

/**
 * CUSTOMER-2 상세. 오늘 세션이 없거나 위치(좌표)를 정하지 않았으면
 * status·locationLabel·openTime·closeTime·distanceM·latitude·longitude 가 모두 null.
 */
export interface FoodTruckDetailView {
  id: number;
  name: string;
  /** 소개글. 없으면 null */
  description: string | null;
  status: StoreSessionStatus | null;
  locationLabel: string | null;
  openTime: string | null;
  closeTime: string | null;
  /** 요청 위치를 받았을 때만 반올림한 거리(m) */
  distanceM: number | null;
  latitude: number | null;
  longitude: number | null;
  menus: FoodTruckDetailMenuView[];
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

  /**
   * CUSTOMER-2. 공유 슬러그로 트럭 상세와 오늘(KST) 정보·메뉴를 돌려준다.
   * - 슬러그 형식이 `SHARE_SLUG_PATTERN` 이 아니거나 트럭이 없으면 404(같은 메시지).
   * - 오늘 세션(상태 무관)이 있고 좌표가 있으면 status·위치·시간·좌표를 채우고,
   *   `location` 을 받았으면 `distanceM` 도 계산한다. 아니면 그 값들은 모두 null.
   * - 메뉴: 세션이 없거나 preparing 이면 트럭의 판매 중 메뉴, open·closed 면 세션 스냅샷.
   *   스냅샷의 품절은 연결된 원본 메뉴의 `sold_out_date` 로 판정하고(한 번에 조회), 원본이 없으면 false.
   * `now` 는 오늘 날짜(KST) 계산에 쓰는 현재 시각이다(테스트에서 고정한다).
   */
  async findByShareSlug(
    shareSlug: string,
    location: GeoPoint | null,
    now: Date = new Date(),
  ): Promise<FoodTruckDetailView> {
    if (!SHARE_SLUG_PATTERN.test(shareSlug)) {
      throw new NotFoundException(FOOD_TRUCK_NOT_FOUND_MESSAGE);
    }
    const foodTruck = await this.customer.findFoodTruckByShareSlug(shareSlug);
    if (!foodTruck) {
      throw new NotFoundException(FOOD_TRUCK_NOT_FOUND_MESSAGE);
    }
    const session = await this.customer.findTodaySession(
      foodTruck.id,
      todayKst(now),
    );
    return {
      id: foodTruck.id,
      name: foodTruck.name,
      description: foodTruck.description,
      ...this.todayInfo(session, location),
      menus: await this.detailMenus(foodTruck.id, session, now),
    };
  }

  /** 오늘 세션의 위치·시간 정보. 세션이 없거나 좌표가 없으면 모두 null(status 포함). */
  private todayInfo(
    session: CustomerTodaySession | null,
    location: GeoPoint | null,
  ): Omit<FoodTruckDetailView, 'id' | 'name' | 'description' | 'menus'> {
    if (!session || session.latitude === null || session.longitude === null) {
      return {
        status: null,
        locationLabel: null,
        openTime: null,
        closeTime: null,
        distanceM: null,
        latitude: null,
        longitude: null,
      };
    }
    const place = { latitude: session.latitude, longitude: session.longitude };
    return {
      status: session.status,
      locationLabel: session.locationLabel,
      openTime: toHourMinute(session.openTime),
      closeTime: toHourMinute(session.closeTime),
      distanceM: location
        ? Math.round(haversineDistanceM(location, place))
        : null,
      latitude: place.latitude,
      longitude: place.longitude,
    };
  }

  private async detailMenus(
    foodTruckId: number,
    session: CustomerTodaySession | null,
    now: Date,
  ): Promise<FoodTruckDetailMenuView[]> {
    if (!session || session.status === 'preparing') {
      const menus = await this.customer.findActiveMenus(foodTruckId);
      return menus.map((menu) => ({
        id: menu.id,
        name: menu.name,
        price: menu.price,
        isSoldOut: isSoldOutToday(menu, now),
      }));
    }
    const snapshots = await this.customer.findSessionMenus(session.id);
    const menuIds = [
      ...new Set(
        snapshots
          .map((snapshot) => snapshot.menuId)
          .filter((id): id is number => id !== null),
      ),
    ];
    const soldOutDates = new Map(
      (await this.customer.findMenuSoldOutDates(foodTruckId, menuIds)).map(
        (menu) => [menu.id, menu.soldOutDate],
      ),
    );
    return snapshots.map((snapshot) => {
      const soldOutDate =
        snapshot.menuId === null
          ? undefined
          : soldOutDates.get(snapshot.menuId);
      return {
        id: snapshot.id,
        name: snapshot.name,
        price: snapshot.price,
        isSoldOut:
          soldOutDate === undefined
            ? false
            : isSoldOutToday({ soldOutDate }, now),
      };
    });
  }
}
