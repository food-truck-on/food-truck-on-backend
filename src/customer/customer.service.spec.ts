import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import {
  boundingBox,
  EARTH_RADIUS_M,
  type BoundingBox,
} from '../common/geo/distance.js';
import type { NearbySessionCandidate } from './customer.model.js';
import type { CustomerRepository } from './customer.repository.js';
import { CustomerService, NEARBY_MAX_RESULTS } from './customer.service.js';

/** 위도 1m 에 해당하는 도 */
const DEG_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);
const CENTER = { lat: 37.5, lng: 127 };

/** 중심에서 정북으로 `meters` 떨어진 후보 */
function candidate(
  truckId: number,
  meters: number,
  overrides: Partial<NearbySessionCandidate> = {},
): NearbySessionCandidate {
  return {
    foodTruckId: truckId,
    status: 'open',
    locationLabel: `장소 ${truckId}`,
    latitude: CENTER.lat + meters * DEG_PER_M,
    longitude: CENTER.lng,
    openTime: '16:00:00',
    closeTime: '21:30:00',
    foodTruck: {
      id: truckId,
      shareSlug: `slug-${truckId}`,
      name: `트럭 ${truckId}`,
    },
    ...overrides,
  };
}

function setup(candidates: NearbySessionCandidate[]) {
  const findTodayCandidates = vi.fn(
    async (_date: string, _box: BoundingBox) => candidates,
  );
  const service = new CustomerService({
    findTodayCandidates,
  } as unknown as CustomerRepository);
  return { service, findTodayCandidates };
}

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');

describe('CustomerService.findNearby', () => {
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('오늘 KST 날짜와 요청 위치·반경의 경계 상자로 후보를 조회한다', async () => {
    const { service, findTodayCandidates } = setup([]);

    await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(findTodayCandidates).toHaveBeenCalledWith(
      '2026-12-09',
      boundingBox({ latitude: CENTER.lat, longitude: CENTER.lng }, 1000),
    );
  });

  it('KST 자정 직전(UTC 14:59)은 아직 전날이다', async () => {
    const { service, findTodayCandidates } = setup([]);

    await service.findNearby(
      { ...CENTER, radius: 1000 },
      new Date('2026-12-08T14:59:59.999Z'),
    );

    expect(findTodayCandidates.mock.calls[0][0]).toBe('2026-12-08');
  });

  it('반경 밖은 빼고, 정확히 radius 인 점은 넣는다', async () => {
    const { service } = setup([
      candidate(1, 500),
      candidate(2, 1000),
      candidate(3, 1001),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => [t.id, t.distanceM])).toEqual([
      [1, 500],
      [2, 1000],
    ]);
  });

  it('거리 오름차순, 반올림한 거리가 같으면 트럭 id 오름차순', async () => {
    const { service } = setup([
      candidate(9, 300.2),
      candidate(4, 120),
      candidate(7, 299.8),
      candidate(2, 800),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => [t.id, t.distanceM])).toEqual([
      [4, 120],
      [7, 300],
      [9, 300],
      [2, 800],
    ]);
  });

  it('total 은 항목 수, open_count 는 open 인 항목 수', async () => {
    const { service } = setup([
      candidate(1, 100, { status: 'open' }),
      candidate(2, 200, { status: 'preparing' }),
      candidate(3, 300, { status: 'open' }),
      candidate(4, 5000, { status: 'open' }),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.total).toBe(3);
    expect(result.openCount).toBe(2);
  });

  it('항목은 트럭 id·slug·이름, HH:mm 시간, 정수 거리, 좌표만 담는다', async () => {
    const { service } = setup([
      candidate(3, 120.4, { openTime: null, closeTime: '21:30:00' }),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks).toEqual([
      {
        id: 3,
        shareSlug: 'slug-3',
        name: '트럭 3',
        status: 'open',
        locationLabel: '장소 3',
        openTime: null,
        closeTime: '21:30',
        distanceM: 120,
        latitude: CENTER.lat + 120.4 * DEG_PER_M,
        longitude: CENTER.lng,
      },
    ]);
  });

  it('임베드된 트럭 정보가 없는 후보는 건너뛰고 경고를 남긴다', async () => {
    const { service } = setup([
      candidate(1, 100, { foodTruck: null }),
      candidate(2, 200),
    ]);

    const result = await service.findNearby({ ...CENTER, radius: 1000 }, NOW);

    expect(result.foodTrucks.map((t) => t.id)).toEqual([2]);
    expect(result.total).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it(`반경 안이 ${NEARBY_MAX_RESULTS}개를 넘으면 가까운 ${NEARBY_MAX_RESULTS}개만 담고 total·open_count 는 전체 기준`, async () => {
    const inside = NEARBY_MAX_RESULTS + 5;
    // 후보는 id 순(먼 것이 작은 id)으로 와서, id 순으로 자르면 가까운 트럭이 빠지는 배치
    const candidates = Array.from({ length: inside }, (_, i) =>
      candidate(i + 1, (inside - i) * 10, {
        status: i % 2 === 0 ? 'open' : 'preparing',
      }),
    );
    candidates.push(candidate(inside + 1, 4000)); // 반경 밖
    const { service } = setup(candidates);

    const result = await service.findNearby({ ...CENTER, radius: 3000 }, NOW);

    expect(result.total).toBe(inside);
    expect(result.openCount).toBe(Math.ceil(inside / 2));
    expect(result.foodTrucks).toHaveLength(NEARBY_MAX_RESULTS);
    expect(result.foodTrucks[0]).toMatchObject({ id: inside, distanceM: 10 });
    expect(result.foodTrucks.at(-1)).toMatchObject({
      id: inside - NEARBY_MAX_RESULTS + 1,
      distanceM: NEARBY_MAX_RESULTS * 10,
    });
    // 가장 먼 5개(id 1~5)가 빠진다.
    expect(result.foodTrucks.map((t) => t.id)).not.toContain(1);
  });

  it(`반경 안이 정확히 ${NEARBY_MAX_RESULTS}개면 모두 담는다`, async () => {
    const { service } = setup(
      Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => candidate(i + 1, i)),
    );

    const result = await service.findNearby({ ...CENTER, radius: 5000 }, NOW);

    expect(result.total).toBe(NEARBY_MAX_RESULTS);
    expect(result.foodTrucks).toHaveLength(NEARBY_MAX_RESULTS);
  });

  it('후보가 없으면 빈 목록과 0', async () => {
    const { service } = setup([]);

    await expect(
      service.findNearby({ ...CENTER, radius: 1000 }, NOW),
    ).resolves.toEqual({ total: 0, openCount: 0, foodTrucks: [] });
  });

  it('저장소 오류는 그대로 전달한다', async () => {
    const service = new CustomerService({
      findTodayCandidates: vi.fn(async () => {
        throw new InternalServerErrorException();
      }),
    } as unknown as CustomerRepository);

    await expect(
      service.findNearby({ ...CENTER, radius: 1000 }, NOW),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
