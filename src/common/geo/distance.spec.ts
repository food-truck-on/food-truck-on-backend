import {
  boundingBox,
  EARTH_RADIUS_M,
  haversineDistanceM,
  type BoundingBox,
  type GeoPoint,
} from './distance.js';

/** 위도 1도(또는 적도에서 경도 1도)의 대원 거리 */
const ONE_DEGREE_M = (Math.PI * EARTH_RADIUS_M) / 180;

/** `origin` 에서 방위각 `bearingDeg` 로 `distanceM` 만큼 간 점(구면 공식) */
function destination(
  origin: GeoPoint,
  bearingDeg: number,
  distanceM: number,
): GeoPoint {
  const rad = Math.PI / 180;
  const angular = distanceM / EARTH_RADIUS_M;
  const lat1 = origin.latitude * rad;
  const lng1 = origin.longitude * rad;
  const bearing = bearingDeg * rad;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) +
      Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { latitude: lat2 / rad, longitude: lng2 / rad };
}

function inBox(box: BoundingBox, point: GeoPoint): boolean {
  const latOk =
    point.latitude >= box.minLatitude && point.latitude <= box.maxLatitude;
  const lngOk =
    box.longitude === null ||
    (point.longitude >= box.longitude.min &&
      point.longitude <= box.longitude.max);
  return latOk && lngOk;
}

describe('haversineDistanceM', () => {
  it('같은 점은 0m', () => {
    const point = { latitude: 37.5665, longitude: 126.978 };
    expect(haversineDistanceM(point, point)).toBe(0);
  });

  it('위도 1도는 반지름 6,371,008.8m 기준 약 111,195m', () => {
    const distance = haversineDistanceM(
      { latitude: 37, longitude: 127 },
      { latitude: 38, longitude: 127 },
    );
    expect(distance).toBeCloseTo(ONE_DEGREE_M, 3);
    expect(Math.round(distance)).toBe(111195);
  });

  it('적도에서 경도 1도도 같은 거리', () => {
    expect(
      haversineDistanceM(
        { latitude: 0, longitude: 0 },
        { latitude: 0, longitude: 1 },
      ),
    ).toBeCloseTo(ONE_DEGREE_M, 3);
  });

  it('알려진 두 점: 서울시청 ↔ 부산시청 약 325km', () => {
    const distance = haversineDistanceM(
      { latitude: 37.5665, longitude: 126.978 },
      { latitude: 35.1796, longitude: 129.0756 },
    );
    expect(distance).toBeGreaterThan(324_000);
    expect(distance).toBeLessThan(326_000);
  });

  it('대칭이다', () => {
    const a = { latitude: 37.1, longitude: 127.2 };
    const b = { latitude: 37.2, longitude: 127.1 };
    expect(haversineDistanceM(a, b)).toBe(haversineDistanceM(b, a));
  });

  it('날짜변경선(경도 ±180)을 사이에 둔 두 점은 짧은 쪽 거리', () => {
    const distance = haversineDistanceM(
      { latitude: 0, longitude: 179.9995 },
      { latitude: 0, longitude: -179.9995 },
    );
    expect(distance).toBeCloseTo(ONE_DEGREE_M * 0.001, 3);
  });

  it('지구 반대편(대척점)도 NaN 없이 반 둘레', () => {
    expect(
      haversineDistanceM(
        { latitude: 0, longitude: 0 },
        { latitude: 0, longitude: 180 },
      ),
    ).toBeCloseTo(Math.PI * EARTH_RADIUS_M, 3);
  });
});

describe('boundingBox', () => {
  it('서울 근처 1000m: 위도 폭은 약 ±0.009도, 경도 폭은 cos 위도만큼 넓다', () => {
    const box = boundingBox({ latitude: 37.5, longitude: 127 }, 1000);

    expect(box.maxLatitude - 37.5).toBeCloseTo(1000 / ONE_DEGREE_M, 5);
    expect(37.5 - box.minLatitude).toBeCloseTo(1000 / ONE_DEGREE_M, 5);
    expect(box.longitude).not.toBeNull();
    const dLng = (box.longitude?.max ?? 0) - 127;
    expect(dLng).toBeCloseTo(
      1000 / ONE_DEGREE_M / Math.cos((37.5 * Math.PI) / 180),
      5,
    );
  });

  it.each([
    [{ latitude: 37.5, longitude: 127 }, 100],
    [{ latitude: 37.5, longitude: 127 }, 5000],
    [{ latitude: -33.9, longitude: 18.4 }, 3000],
    [{ latitude: 0, longitude: 0 }, 5000],
    [{ latitude: 80, longitude: 10 }, 5000],
  ])('%o 반경 %im 원 둘레의 모든 점을 담는다', (center, radius) => {
    const box = boundingBox(center, radius);
    for (let bearing = 0; bearing < 360; bearing += 1) {
      const point = destination(center, bearing, radius);
      expect(haversineDistanceM(center, point)).toBeCloseTo(radius, 3);
      expect(inBox(box, point)).toBe(true);
    }
  });

  it('극 근처(원이 극을 넘음)는 위도를 ±90 으로 자르고 경도 필터를 생략한다', () => {
    const north = boundingBox({ latitude: 89.99, longitude: 0 }, 5000);
    expect(north.maxLatitude).toBe(90);
    expect(north.longitude).toBeNull();

    const south = boundingBox({ latitude: -89.99, longitude: 0 }, 5000);
    expect(south.minLatitude).toBe(-90);
    expect(south.longitude).toBeNull();
  });

  it('극점(cos 위도 = 0)에서도 NaN·Infinity 없이 경도 필터를 생략한다', () => {
    const box = boundingBox({ latitude: 90, longitude: 0 }, 100);
    expect(box.longitude).toBeNull();
    expect(Number.isFinite(box.minLatitude)).toBe(true);
    expect(box.maxLatitude).toBe(90);
  });

  it('경도 범위가 ±180 을 넘으면 경도 필터를 생략한다', () => {
    expect(
      boundingBox({ latitude: 0, longitude: 179.999 }, 1000).longitude,
    ).toBeNull();
    expect(
      boundingBox({ latitude: 0, longitude: -179.999 }, 1000).longitude,
    ).toBeNull();
  });

  it('경도 범위가 ±180 안이면 경도 필터를 쓴다', () => {
    const box = boundingBox({ latitude: 0, longitude: 179.9 }, 1000);
    expect(box.longitude).not.toBeNull();
    expect(box.longitude?.max).toBeLessThanOrEqual(180);
  });
});
