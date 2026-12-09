import type { GeoPoint } from '../common/geo/distance.js';
import { addDays } from '../common/time/kst.js';

/**
 * 시드 데이터 정의와, 실행일·기준점으로 넣을 행을 계산하는 순수 함수.
 * 규칙·표의 원본은 `docs/SEED.md` 다. 내용을 바꾸면 문서도 같이 고친다.
 */

/** 시드 사용자의 소셜 제공자 */
export const SEED_PROVIDER = 'kakao';
/** 시드 사용자 `users.provider_id` 접두사. 바꾸거나 떼지 않는다. */
export const SEED_PROVIDER_ID_PREFIX = 'seed:owner-';
/** `seed:clear` 가 지울 사용자를 고르는 LIKE 패턴(`seed:` 로 시작하는 provider_id) */
export const SEED_PROVIDER_ID_LIKE = 'seed:%';
/** 시드 트럭 `food_trucks.share_slug` 접두사. 바꾸거나 떼지 않는다. */
export const SEED_SLUG_PREFIX = 'seed-';

/** 기본 기준점: 서울시청(프론트 지도 기본 중심 `DEFAULT_CENTER` 와 같음) */
export const DEFAULT_SEED_ORIGIN: GeoPoint = {
  latitude: 37.5666,
  longitude: 126.9784,
};
/** 오늘(KST)부터 세션을 넣을 기본 일수 */
export const DEFAULT_SEED_DAYS = 7;
export const MIN_SEED_DAYS = 1;
export const MAX_SEED_DAYS = 60;
/**
 * `SEED_LAT`·`SEED_LNG` 로 받는 기준점 범위(절댓값). 트럭은 기준점에서 최대 2.5km 떨어지므로
 * 이 범위 안이면 옮긴 좌표가 위도 ±90·경도 ±180 을 넘지 않는다(극·날짜변경선 근처는 받지 않음).
 */
export const MAX_SEED_ORIGIN_LATITUDE = 85;
export const MAX_SEED_ORIGIN_LONGITUDE = 175;

/**
 * 기준점에서 방향·거리로 좌표를 옮길 때 쓰는 반지름(m, WGS84 장반경).
 * `docs/SEED.md` 3-1 표의 좌표는 이 함수의 기본 기준점 출력값(소수 7자리)과 정확히 같다(테스트가 확인).
 * 반경 판정(주변 조회)은 서버의 하버사인 거리(`EARTH_RADIUS_M`)가 하며, 차이는 수 m 이하라 표의 반경 안·밖이 바뀌지 않는다.
 */
const OFFSET_RADIUS_M = 6_378_137;
/** DB `numeric(10, 7)` 에 맞춰 소수 7자리로 반올림한다. */
const COORDINATE_DECIMALS = 7;

export type SeedSessionStatus = 'preparing' | 'open' | 'closed';

/** 방위(도): 북 0, 동 90, 남 180, 서 270 */
export const BEARING = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
} as const;

export interface SeedMenu {
  name: string;
  price: number;
  /** `today` 면 `sold_out_date = 오늘`, `yesterday` 면 `어제`(조회 시 품절이 풀려 보여야 함) */
  soldOut?: 'today' | 'yesterday';
  /** 기본 true. false 면 손님에게 안 보이고 세션 스냅샷에도 안 들어간다. */
  isActive?: boolean;
}

export interface SeedPlace {
  /** 장소 이름. 세션의 `location_label` 로도 쓴다. */
  name: string;
  /** 표시용 주소(기본 기준점 근처 기준 고정 문자열. 기준점을 바꿔도 다시 계산하지 않는다) */
  address: string;
  bearingDeg: number;
  distanceM: number;
}

export interface SeedTodaySession {
  status: SeedSessionStatus;
  /** 오늘 세션이 고른 장소(`places` 의 인덱스) */
  placeIndex: number;
  /** `HH:mm` (KST) */
  openTime: string;
  /** `HH:mm` (KST) */
  closeTime: string;
}

export interface SeedTruck {
  /** 고정 식별자. 바꾸면 기존 트럭이 수정되지 않고 새 트럭이 추가된다. */
  key: string;
  name: string;
  /** 소개글(`food_trucks.description`, 200자 이하). null 이면 소개글 없음 */
  description: string | null;
  menus: readonly SeedMenu[];
  places: readonly SeedPlace[];
  /** null 이면 세션을 만들지 않는다(목록에 안 나옴) */
  today: SeedTodaySession | null;
  /** true 면 어제 날짜의 `closed` 세션과 메뉴 스냅샷을 넣는다(MENU-5 시험용) */
  yesterdayClosedSession: boolean;
}

/** `docs/SEED.md` 3장 표 그대로 */
export const SEED_TRUCKS: readonly SeedTruck[] = [
  {
    key: 'takoyaki',
    name: '타코야끼 달인',
    description: '겉은 바삭, 속은 촉촉한 오사카식 타코야끼를 바로 구워 드려요.',
    menus: [
      { name: '타코야끼 8알', price: 5000 },
      { name: '타코야끼 12알', price: 7000 },
      { name: '치즈 타코야끼', price: 6000, soldOut: 'today' },
    ],
    places: [
      {
        name: '시청역 4번 출구',
        address: '서울 중구 세종대로 110 부근',
        bearingDeg: BEARING.N,
        distanceM: 150,
      },
      {
        name: '덕수궁 돌담길 입구',
        address: '서울 중구 세종대로 99 부근',
        bearingDeg: BEARING.W,
        distanceM: 350,
      },
    ],
    today: {
      status: 'open',
      placeIndex: 0,
      openTime: '11:00',
      closeTime: '21:00',
    },
    yesterdayClosedSession: true,
  },
  {
    key: 'dakkochi',
    name: '불맛 닭꼬치',
    description: '참숯 불맛을 입힌 닭꼬치를 소금·양념·매운맛으로 골라 드세요.',
    menus: [
      { name: '소금 닭꼬치', price: 3500 },
      { name: '양념 닭꼬치', price: 4000 },
      { name: '매운 닭꼬치', price: 4500 },
    ],
    places: [
      {
        name: '무교동 먹자골목',
        address: '서울 중구 무교로 일대',
        bearingDeg: BEARING.E,
        distanceM: 300,
      },
    ],
    today: {
      status: 'open',
      placeIndex: 0,
      openTime: '12:00',
      closeTime: '22:00',
    },
    yesterdayClosedSession: true,
  },
  {
    key: 'tteokbokki',
    name: '할매 떡볶이',
    description: '40년 손맛 그대로, 쫄깃한 쌀떡볶이와 순대·튀김을 팔아요.',
    menus: [
      { name: '떡볶이', price: 4000 },
      { name: '순대', price: 4000 },
      { name: '튀김 모둠', price: 5000 },
      { name: '어묵', price: 1000, isActive: false },
    ],
    places: [
      {
        name: '남대문로 골목 입구',
        address: '서울 중구 남대문로 일대',
        bearingDeg: BEARING.S,
        distanceM: 480,
      },
    ],
    today: {
      status: 'open',
      placeIndex: 0,
      openTime: '11:00',
      closeTime: '20:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'coffee',
    name: '커피 한잔 트럭',
    description: '출근길 한 잔, 매일 아침 볶은 원두로 내리는 커피 트럭이에요.',
    menus: [
      { name: '아메리카노', price: 2500 },
      { name: '카페라테', price: 3500, soldOut: 'yesterday' },
    ],
    places: [
      {
        name: '정동길 입구',
        address: '서울 중구 정동길 일대',
        bearingDeg: BEARING.W,
        distanceM: 660,
      },
    ],
    today: {
      status: 'open',
      placeIndex: 0,
      openTime: '08:00',
      closeTime: '17:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'hotdog',
    name: '수제 핫도그 스탠드',
    description: '매일 직접 만든 소시지로 굽는 수제 핫도그 스탠드예요.',
    menus: [
      { name: '클래식 핫도그', price: 4500 },
      { name: '칠리 핫도그', price: 5500 },
    ],
    places: [
      {
        name: '청계천 광교 앞',
        address: '서울 중구 청계천로 일대',
        bearingDeg: BEARING.NE,
        distanceM: 750,
      },
    ],
    today: {
      status: 'preparing',
      placeIndex: 0,
      openTime: '16:00',
      closeTime: '21:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'bungeoppang',
    name: '황금 붕어빵',
    description: '팥과 슈크림을 꽉 채운 황금빛 붕어빵을 구워요.',
    menus: [
      { name: '팥 붕어빵 3개', price: 2000 },
      { name: '슈크림 붕어빵 3개', price: 2500 },
    ],
    places: [
      {
        name: '서소문 공원 앞',
        address: '서울 중구 서소문로 일대',
        bearingDeg: BEARING.SW,
        distanceM: 870,
      },
    ],
    today: {
      status: 'closed',
      placeIndex: 0,
      openTime: '11:00',
      closeTime: '20:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'burger',
    name: '수제버거 팩토리',
    description: '두툼한 수제 패티를 바로 구워 내는 수제버거 트럭이에요.',
    menus: [
      { name: '치즈버거', price: 8000 },
      { name: '베이컨버거', price: 9500 },
      { name: '감자튀김', price: 3000 },
    ],
    places: [
      {
        name: '남산 순환로 입구',
        address: '서울 중구 소파로 일대',
        bearingDeg: BEARING.SE,
        distanceM: 1700,
      },
    ],
    today: {
      status: 'open',
      placeIndex: 0,
      openTime: '11:00',
      closeTime: '21:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'taco',
    name: '멕시칸 타코 트럭',
    description: '직접 만든 또띠아에 비프·치킨을 듬뿍 올린 멕시칸 타코예요.',
    menus: [
      { name: '비프 타코', price: 6000 },
      { name: '치킨 타코', price: 5500 },
    ],
    places: [
      {
        name: '사직단 앞',
        address: '서울 종로구 사직로 일대',
        bearingDeg: BEARING.NW,
        distanceM: 2500,
      },
    ],
    today: {
      status: 'preparing',
      placeIndex: 0,
      openTime: '17:00',
      closeTime: '23:00',
    },
    yesterdayClosedSession: false,
  },
  {
    key: 'newbie',
    name: '새로 시작한 트럭',
    description: null,
    menus: [],
    places: [],
    today: null,
    yesterdayClosedSession: false,
  },
];

function roundCoordinate(value: number): number {
  return Number(value.toFixed(COORDINATE_DECIMALS));
}

/**
 * 기준점에서 방위 `bearingDeg`(도) 로 `distanceM` 만큼 옮긴 좌표(소수 7자리).
 * 수 km 안에서 쓰는 평면 근사: 북쪽 성분은 위도, 동쪽 성분은 기준 위도의 cos 로 나눠 경도로 바꾼다.
 */
export function offsetPoint(
  origin: GeoPoint,
  bearingDeg: number,
  distanceM: number,
): GeoPoint {
  const rad = Math.PI / 180;
  const north = distanceM * Math.cos(bearingDeg * rad);
  const east = distanceM * Math.sin(bearingDeg * rad);
  const latitude = origin.latitude + north / OFFSET_RADIUS_M / rad;
  const longitude =
    origin.longitude +
    east / (OFFSET_RADIUS_M * Math.cos(origin.latitude * rad)) / rad;
  return {
    latitude: roundCoordinate(latitude),
    longitude: roundCoordinate(longitude),
  };
}

export function seedProviderId(key: string): string {
  return `${SEED_PROVIDER_ID_PREFIX}${key}`;
}

export function seedShareSlug(key: string): string {
  return `${SEED_SLUG_PREFIX}${key}`;
}

/** KST 날짜(`YYYY-MM-DD`)와 시각(`HH:mm`)을 ISO 시각(UTC)으로 바꾼다. */
export function kstDateTimeToIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+09:00`).toISOString();
}

export interface PlannedMenu {
  name: string;
  price: number;
  soldOutDate: string | null;
  isActive: boolean;
}

export interface PlannedLocation {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

export interface PlannedSession {
  sessionDate: string;
  status: SeedSessionStatus;
  /** 세션이 고른 장소 이름(같은 트럭의 `locations` 중 하나) */
  locationName: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  openTime: string;
  closeTime: string;
  /** `open`·`closed` 면 그날 영업 시작 시각, `preparing` 이면 null */
  openedAt: string | null;
  /** `closed` 면 그날 영업 종료 시각, 그 밖은 null */
  closedAt: string | null;
  /** 스냅샷(`session_menus`)에 넣을 메뉴 이름. 판매 중(`is_active`) 메뉴만, 품절과 무관(오픈 DB 함수와 같은 규칙) */
  snapshotMenuNames: string[];
}

export interface PlannedTruck {
  key: string;
  user: { provider: string; providerId: string; nickname: string };
  truck: { name: string; description: string | null; shareSlug: string };
  menus: PlannedMenu[];
  locations: PlannedLocation[];
  sessions: PlannedSession[];
}

export interface SeedPlanOptions {
  origin: GeoPoint;
  /** 실행일(KST, `YYYY-MM-DD`) */
  today: string;
  /** 오늘부터 세션을 넣을 일수 */
  days: number;
}

function soldOutDate(menu: SeedMenu, today: string): string | null {
  if (menu.soldOut === 'today') return today;
  if (menu.soldOut === 'yesterday') return addDays(today, -1);
  return null;
}

function planSession(
  sessionDate: string,
  status: SeedSessionStatus,
  today: SeedTodaySession,
  location: PlannedLocation,
  menus: readonly PlannedMenu[],
): PlannedSession {
  const started = status !== 'preparing';
  return {
    sessionDate,
    status,
    locationName: location.name,
    locationLabel: location.name,
    latitude: location.latitude,
    longitude: location.longitude,
    openTime: today.openTime,
    closeTime: today.closeTime,
    openedAt: started ? kstDateTimeToIso(sessionDate, today.openTime) : null,
    closedAt:
      status === 'closed'
        ? kstDateTimeToIso(sessionDate, today.closeTime)
        : null,
    snapshotMenuNames: started
      ? menus.filter((menu) => menu.isActive).map((menu) => menu.name)
      : [],
  };
}

/** 기준점·실행일·일수로 넣을 행을 계산한다(DB 접근 없음). */
export function buildSeedPlan(
  options: SeedPlanOptions,
  trucks: readonly SeedTruck[] = SEED_TRUCKS,
): PlannedTruck[] {
  const { origin, today, days } = options;
  return trucks.map((seed) => {
    const menus: PlannedMenu[] = seed.menus.map((menu) => ({
      name: menu.name,
      price: menu.price,
      soldOutDate: soldOutDate(menu, today),
      isActive: menu.isActive ?? true,
    }));
    const locations: PlannedLocation[] = seed.places.map((place) => ({
      name: place.name,
      address: place.address,
      ...offsetPoint(origin, place.bearingDeg, place.distanceM),
    }));
    const sessions: PlannedSession[] = [];
    if (seed.today) {
      const location = locations[seed.today.placeIndex];
      if (!location) {
        throw new Error(`시드 트럭 ${seed.key} 의 오늘 장소가 없습니다.`);
      }
      if (seed.yesterdayClosedSession) {
        sessions.push(
          planSession(
            addDays(today, -1),
            'closed',
            seed.today,
            location,
            menus,
          ),
        );
      }
      for (let offset = 0; offset < days; offset += 1) {
        sessions.push(
          planSession(
            addDays(today, offset),
            seed.today.status,
            seed.today,
            location,
            menus,
          ),
        );
      }
    }
    return {
      key: seed.key,
      user: {
        provider: SEED_PROVIDER,
        providerId: seedProviderId(seed.key),
        nickname: `${seed.name} 사장님`,
      },
      truck: {
        name: seed.name,
        description: seed.description,
        shareSlug: seedShareSlug(seed.key),
      },
      menus,
      locations,
      sessions,
    };
  });
}
