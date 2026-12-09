/** 하버사인 거리 계산에 쓰는 지구 평균 반지름(m, IUGG 평균 반지름) */
export const EARTH_RADIUS_M = 6_371_008.8;

/**
 * 경계 상자를 원보다 조금 넓게 잡는 여유(도). 약 0.1m.
 * 부동소수 오차와 DB `numeric(10, 7)` 반올림 때문에 경계에 딱 걸친 점이 빠지지 않게 한다.
 * 상자는 후보를 고르는 용도라 넓어도 결과는 하버사인 거리로 다시 거른다.
 */
const BOX_MARGIN_DEG = 1e-6;

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** 위·경도 범위로 고른 후보 상자. `longitude` 가 null 이면 경도로 거르지 않는다. */
export interface BoundingBox {
  minLatitude: number;
  maxLatitude: number;
  longitude: { min: number; max: number } | null;
}

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** 두 좌표 사이의 대원 거리(m, 반올림하지 않음). 하버사인 공식, 반지름 `EARTH_RADIUS_M`. */
export function haversineDistanceM(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.latitude)) *
      Math.cos(toRadians(b.latitude)) *
      Math.sin(dLng / 2) ** 2;
  // 부동소수 오차로 h 가 1 을 살짝 넘으면 asin 이 NaN 이 되므로 막는다.
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * `center` 에서 `radiusM` 안의 모든 점을 담는 위·경도 상자.
 * 하버사인과 같은 구(반지름 `EARTH_RADIUS_M`) 위에서 정확한 범위를 쓴다
 * (위도 ± r/R, 경도 ± asin(sin(r/R) / cos 위도)). 그래서 상자가 원보다 작아지지 않는다.
 *
 * 경도 필터는 아래 경우 생략한다(`longitude: null`). 상자는 후보를 줄이는 용도라 넓게 잡아도
 * 하버사인으로 다시 거르므로 결과는 같고, 두 구간으로 나누는 것보다 단순하고 틀릴 일이 없다.
 * - 원이 극을 포함하거나 극에 너무 가까워 경도 폭이 정의되지 않을 때(cos 위도 ≈ 0 포함)
 * - 경도 범위가 ±180 을 넘을 때(날짜변경선 근처. 넘친 쪽을 반대편 구간으로 나누지 않는다)
 */
export function boundingBox(center: GeoPoint, radiusM: number): BoundingBox {
  const angular = radiusM / EARTH_RADIUS_M;
  const dLat = toDegrees(angular) + BOX_MARGIN_DEG;
  const minLatitude = Math.max(-90, center.latitude - dLat);
  const maxLatitude = Math.min(90, center.latitude + dLat);
  if (minLatitude <= -90 || maxLatitude >= 90) {
    return { minLatitude, maxLatitude, longitude: null };
  }
  const ratio = Math.sin(angular) / Math.cos(toRadians(center.latitude));
  if (!Number.isFinite(ratio) || ratio >= 1) {
    return { minLatitude, maxLatitude, longitude: null };
  }
  const dLng = toDegrees(Math.asin(ratio)) + BOX_MARGIN_DEG;
  const min = center.longitude - dLng;
  const max = center.longitude + dLng;
  if (min < -180 || max > 180) {
    return { minLatitude, maxLatitude, longitude: null };
  }
  return { minLatitude, maxLatitude, longitude: { min, max } };
}
