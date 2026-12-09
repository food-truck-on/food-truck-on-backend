import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { haversineDistanceM } from '../common/geo/distance.js';
import {
  buildSeedPlan,
  DEFAULT_SEED_ORIGIN,
  kstDateTimeToIso,
  offsetPoint,
  SEED_TRUCKS,
  type PlannedTruck,
} from './seed-data.js';

const TODAY = '2026-12-09';
const YESTERDAY = '2026-12-08';

function plan(days = 7, origin = DEFAULT_SEED_ORIGIN): PlannedTruck[] {
  return buildSeedPlan({ origin, today: TODAY, days });
}

function byKey(trucks: PlannedTruck[], key: string): PlannedTruck {
  const truck = trucks.find((item) => item.key === key);
  if (!truck) throw new Error(`no truck ${key}`);
  return truck;
}

/** 손님 주변 조회(CUSTOMER-1)처럼: 오늘 세션이 preparing·open 이고 반경 안인 트럭 */
function nearby(
  trucks: PlannedTruck[],
  radius: number,
  origin = DEFAULT_SEED_ORIGIN,
) {
  return todaySessionsWithin(trucks, radius, origin).filter(
    ({ status }) => status !== 'closed',
  );
}

/** 상태와 관계없이 오늘 세션 위치가 반경 안인 트럭(SEED.md 표의 "반경 안" 대수) */
function todaySessionsWithin(
  trucks: PlannedTruck[],
  radius: number,
  origin = DEFAULT_SEED_ORIGIN,
) {
  return trucks.flatMap((truck) =>
    truck.sessions
      .filter((session) => session.sessionDate === TODAY)
      .filter((session) => haversineDistanceM(origin, session) <= radius)
      .map((session) => ({ key: truck.key, status: session.status })),
  );
}

describe('SEED_TRUCKS (docs/SEED.md 3장 표)', () => {
  it('트럭 9대, 키·이름이 표와 같다', () => {
    expect(SEED_TRUCKS.map(({ key, name }) => [key, name])).toEqual([
      ['takoyaki', '타코야끼 달인'],
      ['dakkochi', '불맛 닭꼬치'],
      ['tteokbokki', '할매 떡볶이'],
      ['coffee', '커피 한잔 트럭'],
      ['hotdog', '수제 핫도그 스탠드'],
      ['bungeoppang', '황금 붕어빵'],
      ['burger', '수제버거 팩토리'],
      ['taco', '멕시칸 타코 트럭'],
      ['newbie', '새로 시작한 트럭'],
    ]);
  });

  it('오늘 상태·영업 시간이 표와 같다', () => {
    expect(
      SEED_TRUCKS.map(({ key, today }) =>
        today
          ? [key, today.status, today.openTime, today.closeTime]
          : [key, null],
      ),
    ).toEqual([
      ['takoyaki', 'open', '11:00', '21:00'],
      ['dakkochi', 'open', '12:00', '22:00'],
      ['tteokbokki', 'open', '11:00', '20:00'],
      ['coffee', 'open', '08:00', '17:00'],
      ['hotdog', 'preparing', '16:00', '21:00'],
      ['bungeoppang', 'closed', '11:00', '20:00'],
      ['burger', 'open', '11:00', '21:00'],
      ['taco', 'preparing', '17:00', '23:00'],
      ['newbie', null],
    ]);
  });

  it('메뉴 이름·가격이 표와 같다', () => {
    expect(
      Object.fromEntries(
        SEED_TRUCKS.map(({ key, menus }) => [
          key,
          menus.map(({ name, price }) => `${name} ${price}`),
        ]),
      ),
    ).toEqual({
      takoyaki: [
        '타코야끼 8알 5000',
        '타코야끼 12알 7000',
        '치즈 타코야끼 6000',
      ],
      dakkochi: ['소금 닭꼬치 3500', '양념 닭꼬치 4000', '매운 닭꼬치 4500'],
      tteokbokki: ['떡볶이 4000', '순대 4000', '튀김 모둠 5000', '어묵 1000'],
      coffee: ['아메리카노 2500', '카페라테 3500'],
      hotdog: ['클래식 핫도그 4500', '칠리 핫도그 5500'],
      bungeoppang: ['팥 붕어빵 3개 2000', '슈크림 붕어빵 3개 2500'],
      burger: ['치즈버거 8000', '베이컨버거 9500', '감자튀김 3000'],
      taco: ['비프 타코 6000', '치킨 타코 5500'],
      newbie: [],
    });
  });

  it('트럭마다 메뉴 이름·장소 이름이 겹치지 않는다(저장 후 id 매핑 키)', () => {
    for (const truck of SEED_TRUCKS) {
      expect(new Set(truck.menus.map(({ name }) => name)).size).toBe(
        truck.menus.length,
      );
      expect(new Set(truck.places.map(({ name }) => name)).size).toBe(
        truck.places.length,
      );
    }
  });

  it('장소 수: 타코야끼 2곳(시청역 4번 출구·덕수궁 돌담길 입구), 닭꼬치 무교동 먹자골목, 그 밖 1곳, newbie 없음', () => {
    const takoyaki = SEED_TRUCKS.find(({ key }) => key === 'takoyaki');
    expect(takoyaki?.places.map(({ name }) => name)).toEqual([
      '시청역 4번 출구',
      '덕수궁 돌담길 입구',
    ]);
    expect(takoyaki?.today?.placeIndex).toBe(0);
    expect(
      SEED_TRUCKS.find(({ key }) => key === 'dakkochi')?.places.map(
        ({ name }) => name,
      ),
    ).toEqual(['무교동 먹자골목']);
    for (const truck of SEED_TRUCKS) {
      if (['takoyaki', 'newbie'].includes(truck.key)) continue;
      expect(truck.places).toHaveLength(1);
    }
    expect(SEED_TRUCKS.find(({ key }) => key === 'newbie')?.places).toEqual([]);
  });
});

/** 오늘 세션 좌표를 소수 7자리 문자열로(SEED.md 표 표기와 같게) */
function todayCoordinates(key: string): [string, string] {
  const session = byKey(plan(), key).sessions.find(
    ({ sessionDate }) => sessionDate === TODAY,
  );
  if (!session) throw new Error(`no today session ${key}`);
  return [session.latitude.toFixed(7), session.longitude.toFixed(7)];
}

/** docs/SEED.md 3-1 표에서 키 칸이 `` `키` `` 이고 5번째 칸이 소수 7자리인 행의 (위도, 경도)를 읽는다. */
function seedDocCoordinates(): Map<string, [string, string]> {
  const doc = readFileSync(join(process.cwd(), 'docs', 'SEED.md'), 'utf8');
  const rows = new Map<string, [string, string]>();
  for (const line of doc.split(/\r?\n/)) {
    const cells = line.split('|').map((cell) => cell.trim());
    const key = /^`([a-z]+)`$/.exec(cells[1] ?? '')?.[1];
    if (key && /^-?\d+\.\d{7}$/.test(cells[5] ?? '')) {
      rows.set(key, [cells[5], cells[6]]);
    }
  }
  return rows;
}

/**
 * docs/SEED.md 3-1 의 소개글 표(`| 키 | 소개글 |` 머리줄 아래)를 읽는다.
 * 소개글 칸이 `(없음, null)` 표기(null 은 코드 표기)면 null 로 본다.
 */
function seedDocDescriptions(): Map<string, string | null> {
  const doc = readFileSync(join(process.cwd(), 'docs', 'SEED.md'), 'utf8');
  const lines = doc.split(/\r?\n/);
  const header = lines.findIndex((line) => line.trim() === '| 키 | 소개글 |');
  const rows = new Map<string, string | null>();
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|').map((cell) => cell.trim());
    const key = /^`([a-z]+)`$/.exec(cells[1] ?? '')?.[1];
    if (key) {
      rows.set(key, cells[2] === '(없음, `null`)' ? null : cells[2]);
    }
  }
  return rows;
}

describe('소개글 (food_trucks.description)', () => {
  it('모든 트럭이 200자 이하 소개글(앞뒤 공백 없음)을 갖고, newbie 만 null 이다', () => {
    for (const truck of SEED_TRUCKS) {
      if (truck.key === 'newbie') {
        expect(truck.description).toBeNull();
        continue;
      }
      expect(typeof truck.description).toBe('string');
      const description = truck.description as string;
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(200);
      expect(description).toBe(description.trim());
    }
  });

  it('계획(PlannedTruck)에 트럭 소개글이 그대로 실린다', () => {
    for (const truck of plan()) {
      const seed = SEED_TRUCKS.find(({ key }) => key === truck.key);
      expect(truck.truck.description).toBe(seed?.description);
    }
  });

  it('docs/SEED.md 3-1 소개글 표와 데이터가 정확히 같다(문서·데이터가 어긋나면 실패)', () => {
    const doc = seedDocDescriptions();
    expect([...doc.keys()]).toEqual(SEED_TRUCKS.map(({ key }) => key));
    for (const truck of SEED_TRUCKS) {
      expect(doc.get(truck.key)).toBe(truck.description);
    }
  });
});

describe('offsetPoint', () => {
  it.each([
    ['takoyaki', '37.5679475', '126.9784000'],
    ['dakkochi', '37.5666000', '126.9817999'],
    ['tteokbokki', '37.5622881', '126.9784000'],
    ['coffee', '37.5666000', '126.9709201'],
    ['hotdog', '37.5713640', '126.9844103'],
    ['bungeoppang', '37.5610737', '126.9714281'],
    ['burger', '37.5558015', '126.9920233'],
    ['taco', '37.5824801', '126.9583657'],
  ])('%s 오늘 위치가 표의 좌표(소수 7자리)와 정확히 같다', (key, lat, lng) => {
    expect(todayCoordinates(key)).toEqual([lat, lng]);
  });

  it('docs/SEED.md 3-1 표의 좌표와 데이터가 정확히 같다(문서·데이터가 어긋나면 실패)', () => {
    const doc = seedDocCoordinates();
    const withToday = SEED_TRUCKS.filter(({ today }) => today !== null).map(
      ({ key }) => key,
    );
    expect([...doc.keys()]).toEqual(withToday);
    for (const key of withToday) {
      expect(todayCoordinates(key)).toEqual(doc.get(key));
    }
  });

  it.each([
    [85, 175],
    [-85, -175],
    [85, -175],
    [-85, 175],
  ])(
    '허용하는 가장 끝 기준점(%d, %d)에서도 모든 좌표가 범위·numeric(10, 7) 안이다',
    (latitude, longitude) => {
      const trucks = plan(1, { latitude, longitude });
      const points = trucks.flatMap((truck) => [
        ...truck.locations,
        ...truck.sessions,
      ]);
      expect(points.length).toBeGreaterThan(0);
      for (const point of points) {
        expect(Math.abs(point.latitude)).toBeLessThanOrEqual(90);
        expect(Math.abs(point.longitude)).toBeLessThanOrEqual(180);
        expect(point.latitude).toBe(Number(point.latitude.toFixed(7)));
        expect(point.longitude).toBe(Number(point.longitude.toFixed(7)));
      }
    },
  );

  it('소수 7자리로 반올림한다(numeric(10, 7))', () => {
    const point = offsetPoint(DEFAULT_SEED_ORIGIN, 33, 1234);
    expect(point.latitude).toBe(Number(point.latitude.toFixed(7)));
    expect(point.longitude).toBe(Number(point.longitude.toFixed(7)));
  });

  it('거리 0 이면 기준점 그대로', () => {
    expect(offsetPoint(DEFAULT_SEED_ORIGIN, 90, 0)).toEqual(
      DEFAULT_SEED_ORIGIN,
    );
  });
});

describe('buildSeedPlan', () => {
  it('사용자: provider kakao, provider_id seed:owner-{키}, 닉네임 "{트럭 이름} 사장님", 슬러그 seed-{키}', () => {
    const trucks = plan();
    expect(trucks).toHaveLength(9);
    for (const truck of trucks) {
      expect(truck.user).toEqual({
        provider: 'kakao',
        providerId: `seed:owner-${truck.key}`,
        nickname: `${truck.truck.name} 사장님`,
      });
      expect(truck.truck.shareSlug).toBe(`seed-${truck.key}`);
    }
  });

  it('기본 반경 1km: 오늘 세션 6대(영업 중 4) — 손님 목록에는 closed 를 뺀 5대', () => {
    const within = todaySessionsWithin(plan(), 1000);
    expect(within.map(({ key }) => key).sort()).toEqual(
      [
        'bungeoppang',
        'coffee',
        'dakkochi',
        'hotdog',
        'takoyaki',
        'tteokbokki',
      ].sort(),
    );
    expect(within.filter(({ status }) => status === 'open')).toHaveLength(4);
    expect(nearby(plan(), 1000)).toHaveLength(5);
  });

  it('반경 3km: 오늘 세션 8대(영업 중 5) — 손님 목록에는 closed 를 뺀 7대', () => {
    const within = todaySessionsWithin(plan(), 3000);
    expect(within).toHaveLength(8);
    expect(within.filter(({ status }) => status === 'open')).toHaveLength(5);
    expect(nearby(plan(), 3000)).toHaveLength(7);
  });

  it('기준점을 옮겨도 같은 방향·거리라 반경 안 대수가 같다', () => {
    const busan = { latitude: 35.1796, longitude: 129.0756 };
    const trucks = plan(7, busan);
    expect(todaySessionsWithin(trucks, 1000, busan)).toHaveLength(6);
    expect(todaySessionsWithin(trucks, 3000, busan)).toHaveLength(8);
    expect(todaySessionsWithin(trucks, 3000, DEFAULT_SEED_ORIGIN)).toHaveLength(
      0,
    );
  });

  it('품절: 치즈 타코야끼는 오늘, 카페라테는 어제. 어묵은 비활성. 나머지는 판매 중·품절 아님', () => {
    const trucks = plan();
    const menus = trucks.flatMap((truck) =>
      truck.menus.map((menu) => ({ key: truck.key, ...menu })),
    );
    const special = menus.filter(
      (menu) => menu.soldOutDate !== null || !menu.isActive,
    );
    expect(special).toEqual([
      {
        key: 'takoyaki',
        name: '치즈 타코야끼',
        price: 6000,
        soldOutDate: TODAY,
        isActive: true,
      },
      {
        key: 'tteokbokki',
        name: '어묵',
        price: 1000,
        soldOutDate: null,
        isActive: false,
      },
      {
        key: 'coffee',
        name: '카페라테',
        price: 3500,
        soldOutDate: YESTERDAY,
        isActive: true,
      },
    ]);
  });

  it('세션은 오늘부터 SEED_DAYS 일, 날마다 오늘과 같은 상태', () => {
    const trucks = plan(3);
    const hotdog = byKey(trucks, 'hotdog');
    expect(
      hotdog.sessions.map(({ sessionDate, status }) => [sessionDate, status]),
    ).toEqual([
      ['2026-12-09', 'preparing'],
      ['2026-12-10', 'preparing'],
      ['2026-12-11', 'preparing'],
    ]);
    expect(byKey(trucks, 'newbie').sessions).toEqual([]);
    expect(byKey(plan(1), 'burger').sessions).toHaveLength(1);
    expect(byKey(plan(60), 'burger').sessions).toHaveLength(60);
  });

  it('어제 closed 세션은 takoyaki·dakkochi 에만, 스냅샷 포함', () => {
    const trucks = plan();
    const yesterday = trucks.flatMap((truck) =>
      truck.sessions
        .filter(({ sessionDate }) => sessionDate === YESTERDAY)
        .map((session) => ({ key: truck.key, session })),
    );
    expect(yesterday.map(({ key }) => key)).toEqual(['takoyaki', 'dakkochi']);
    for (const { session } of yesterday) {
      expect(session.status).toBe('closed');
      expect(session.snapshotMenuNames.length).toBeGreaterThan(0);
      expect(session.closedAt).not.toBeNull();
    }
    expect(yesterday[0].session.openedAt).toBe('2026-12-08T02:00:00.000Z');
  });

  it('open·closed 세션: opened_at 은 그날 영업 시작(KST), 스냅샷은 판매 중 메뉴(품절 무관)', () => {
    const trucks = plan();
    const takoyaki = byKey(trucks, 'takoyaki').sessions.find(
      ({ sessionDate }) => sessionDate === TODAY,
    );
    expect(takoyaki?.openedAt).toBe(kstDateTimeToIso(TODAY, '11:00'));
    expect(takoyaki?.openedAt).toBe('2026-12-09T02:00:00.000Z');
    expect(takoyaki?.closedAt).toBeNull();
    expect(takoyaki?.snapshotMenuNames).toEqual([
      '타코야끼 8알',
      '타코야끼 12알',
      '치즈 타코야끼',
    ]);

    const tteokbokki = byKey(trucks, 'tteokbokki').sessions[0];
    expect(tteokbokki.snapshotMenuNames).toEqual([
      '떡볶이',
      '순대',
      '튀김 모둠',
    ]);

    const bungeoppang = byKey(trucks, 'bungeoppang').sessions[0];
    expect(bungeoppang.status).toBe('closed');
    expect(bungeoppang.openedAt).toBe('2026-12-09T02:00:00.000Z');
    expect(bungeoppang.closedAt).toBe('2026-12-09T11:00:00.000Z');
    expect(bungeoppang.snapshotMenuNames).toHaveLength(2);
  });

  it('preparing 세션: 위치·시간은 설정, opened_at·스냅샷 없음, 판매 중 메뉴가 있어 바로 오픈 가능', () => {
    const hotdog = byKey(plan(), 'hotdog');
    const session = hotdog.sessions[0];
    expect(session).toMatchObject({
      status: 'preparing',
      locationLabel: '청계천 광교 앞',
      openTime: '16:00',
      closeTime: '21:00',
      openedAt: null,
      closedAt: null,
      snapshotMenuNames: [],
    });
    expect(hotdog.menus.some(({ isActive }) => isActive)).toBe(true);
  });

  it('세션 위치는 그 트럭 장소 중 하나이고 좌표·이름이 같다', () => {
    for (const truck of plan()) {
      for (const session of truck.sessions) {
        const location = truck.locations.find(
          ({ name }) => name === session.locationName,
        );
        expect(location).toBeDefined();
        expect(session.latitude).toBe(location?.latitude);
        expect(session.longitude).toBe(location?.longitude);
        expect(session.locationLabel).toBe(location?.name);
      }
    }
  });

  it('트럭마다 세션 날짜가 겹치지 않는다((food_truck_id, session_date) unique)', () => {
    for (const truck of plan(60)) {
      const dates = truck.sessions.map(({ sessionDate }) => sessionDate);
      expect(new Set(dates).size).toBe(dates.length);
    }
  });
});
