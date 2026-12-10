import { Test } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import {
  OAUTH_CLIENTS,
  type OAuthClients,
} from '../src/auth/oauth/oauth-provider.client.js';
import { FoodTrucksRepository } from '../src/food-trucks/food-trucks.repository.js';
import { LocationsRepository } from '../src/locations/locations.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryLocationsRepository } from './support/location-fakes.js';

/** 경로 조각. 공백 등은 인코딩해 서버가 원문 그대로 받게 한다. */
const seg = (value: number | string) => encodeURIComponent(String(value));

/** 양의 정수가 아닌 경로 파라미터 원문 */
const INVALID_IDS = ['abc', '0', '-1', '1.5', '01', '1e3', ' 1', '+1', '1.0'];

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

const happy = {
  name: '행복아파트 정문',
  address: '행복아파트 정문 앞',
  latitude: 37.1234567,
  longitude: 127.1234567,
};

const park = {
  name: '중앙공원 주차장',
  address: '중앙공원 주차장 입구',
  latitude: 37.2345678,
  longitude: 127.2345678,
};

describe('Locations (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let locations: InMemoryLocationsRepository;
  const oauth = {
    kakao: new FakeOAuthClient(),
    google: new FakeOAuthClient(),
  } satisfies OAuthClients;

  async function login(code: string, providerId: string) {
    oauth.kakao.profiles.set(code, { providerId, nickname: '사장님' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/social')
      .send({ provider: 'kakao', provider_token: code })
      .expect(200);
    return `Bearer ${res.body.access_token as string}`;
  }

  /** 로그인하고 트럭을 등록한다. */
  async function owner(code = 'code-1', providerId = 'kakao-owner') {
    const bearer = await login(code, providerId);
    const res = await request(app.getHttpServer())
      .post('/api/v1/food-trucks')
      .set('Authorization', bearer)
      .send({ name: '타코야끼 달인' })
      .expect(201);
    return { bearer, truckId: res.body.id as number };
  }

  function withAuth(req: request.Test, authorization?: string) {
    return authorization === undefined
      ? req
      : req.set('Authorization', authorization);
  }

  function list(truckId: number | string, authorization?: string) {
    return withAuth(
      request(app.getHttpServer()).get(
        `/api/v1/food-trucks/${seg(truckId)}/locations`,
      ),
      authorization,
    );
  }

  function add(
    truckId: number | string,
    body: unknown,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer())
        .post(`/api/v1/food-trucks/${seg(truckId)}/locations`)
        .send(body as object),
      authorization,
    );
  }

  function remove(
    truckId: number | string,
    locationId: number | string,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer()).delete(
        `/api/v1/food-trucks/${seg(truckId)}/locations/${seg(locationId)}`,
      ),
      authorization,
    );
  }

  function favorite(
    truckId: number | string,
    locationId: number | string,
    body: unknown,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer())
        .patch(
          `/api/v1/food-trucks/${seg(truckId)}/locations/${seg(locationId)}/favorite`,
        )
        .send(body as object),
      authorization,
    );
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    locations = new InMemoryLocationsRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(FoodTrucksRepository)
      .useValue(foodTrucks)
      .overrideProvider(LocationsRepository)
      .useValue(locations)
      .overrideProvider(OAUTH_CLIENTS)
      .useValue(oauth)
      .compile();

    app = moduleRef.createNestApplication();
    setupApp(app, { swaggerEnabled: true });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    users.users.clear();
    foodTrucks.clear();
    locations.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('GET /api/v1/food-trucks/:foodTruckId/locations', () => {
    it('장소가 없으면 200 빈 배열', async () => {
      const { bearer, truckId } = await owner();

      const res = await list(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('등록 순으로 명세의 키만 돌려준다', async () => {
      const { bearer, truckId } = await owner();
      await add(truckId, happy, bearer).expect(201);
      await add(truckId, park, bearer).expect(201);

      const res = await list(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        { id: expect.any(Number), ...happy, is_favorite: false },
        { id: expect.any(Number), ...park, is_favorite: false },
      ]);
      expect(res.body[0].id).toBeLessThan(res.body[1].id);
      expect(Object.keys(res.body[0]).sort()).toEqual([
        'address',
        'id',
        'is_favorite',
        'latitude',
        'longitude',
        'name',
      ]);
    });

    it('다른 트럭의 장소는 보이지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      await add(a.truckId, happy, a.bearer).expect(201);

      const res = await list(b.truckId, b.bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('POST /api/v1/food-trucks/:foodTruckId/locations', () => {
    it('201 로 만든 장소를 돌려주고 저장한다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId, happy, bearer);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        ...happy,
        is_favorite: false,
      });
      expect(locations.locations.get(res.body.id as number)?.foodTruckId).toBe(
        truckId,
      );
    });

    it('새 장소는 고정하지 않은 상태이고, 본문의 is_favorite 는 무시한다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId, { ...happy, is_favorite: true }, bearer);

      expect(res.status).toBe(201);
      expect(res.body.is_favorite).toBe(false);
      expect(locations.locations.get(res.body.id as number)?.isFavorite).toBe(
        false,
      );
    });

    it('name·address 의 앞뒤 공백을 제거해 저장하고 응답한다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(
        truckId,
        {
          ...happy,
          name: '  행복아파트 정문 ',
          address: ' 행복아파트 정문 앞  ',
        },
        bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('행복아파트 정문');
      expect(res.body.address).toBe('행복아파트 정문 앞');
    });

    it('좌표는 저장된 값(소수 7자리)으로 돌려준다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(
        truckId,
        { ...happy, latitude: 37.123456789, longitude: 127.123456789 },
        bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body.latitude).toBe(37.1234568);
      expect(res.body.longitude).toBe(127.1234568);
    });

    it('경계값(30자 이름·100자 주소·±90·±180)은 받고, 같은 이름도 허용한다', async () => {
      const { bearer, truckId } = await owner();
      const body = {
        name: '가'.repeat(30),
        address: '나'.repeat(100),
        latitude: -90,
        longitude: 180,
      };

      await add(truckId, body, bearer).expect(201);
      await add(
        truckId,
        { ...body, latitude: 90, longitude: -180 },
        bearer,
      ).expect(201);

      expect(locations.locations.size).toBe(2);
    });

    it.each<[string, unknown]>([
      ['본문 없음', {}],
      ['name 누락', { ...happy, name: undefined }],
      ['name 빈 문자열', { ...happy, name: '' }],
      ['name 공백만', { ...happy, name: '   ' }],
      ['name 31자', { ...happy, name: '가'.repeat(31) }],
      ['name 숫자', { ...happy, name: 123 }],
      ['address 누락', { ...happy, address: undefined }],
      ['address 공백만', { ...happy, address: '  ' }],
      ['address 101자', { ...happy, address: '가'.repeat(101) }],
      ['latitude 누락', { ...happy, latitude: undefined }],
      ['latitude 91', { ...happy, latitude: 91 }],
      ['latitude -90.0000001', { ...happy, latitude: -90.0000001 }],
      ['latitude 문자열', { ...happy, latitude: '37.1' }],
      ['latitude null', { ...happy, latitude: null }],
      ['longitude 누락', { ...happy, longitude: undefined }],
      ['longitude 181', { ...happy, longitude: 181 }],
      ['longitude 문자열', { ...happy, longitude: '127.1' }],
    ])('%s 이면 400 BAD_REQUEST, 저장하지 않는다', async (_label, body) => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId, body, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      expect(locations.locations.size).toBe(0);
    });
  });

  describe('DELETE /api/v1/food-trucks/:foodTruckId/locations/:locationId', () => {
    it('204 로 지우고 목록에서 사라진다', async () => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      await add(truckId, park, bearer).expect(201);

      const res = await remove(truckId, created.body.id as number, bearer);

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      const after = await list(truckId, bearer).expect(200);
      expect(after.body).toEqual([
        { id: expect.any(Number), ...park, is_favorite: false },
      ]);
    });

    it('없는 장소면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await remove(truckId, 999, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('내 트럭 경로로 다른 트럭의 장소를 지우려 하면 404, 장소는 남는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, happy, a.bearer).expect(201);

      const res = await remove(b.truckId, created.body.id as number, b.bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(locations.locations.size).toBe(1);
    });

    it.each(INVALID_IDS)(':locationId 가 %s 이면 400', async (locationId) => {
      const { bearer, truckId } = await owner();

      const res = await remove(truckId, locationId, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });
  });

  describe('PATCH /api/v1/food-trucks/:foodTruckId/locations/:locationId/favorite', () => {
    it('true 로 고정하고 false 로 해제한다. 200 으로 바뀐 장소 전체를 돌려준다', async () => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      const id = created.body.id as number;

      const on = await favorite(truckId, id, { is_favorite: true }, bearer);

      expect(on.status).toBe(200);
      expect(on.body).toEqual({ id, ...happy, is_favorite: true });
      expect(locations.locations.get(id)?.isFavorite).toBe(true);

      const off = await favorite(truckId, id, { is_favorite: false }, bearer);

      expect(off.status).toBe(200);
      expect(off.body).toEqual({ id, ...happy, is_favorite: false });
      expect(locations.locations.get(id)?.isFavorite).toBe(false);
    });

    it('같은 값으로 다시 보내도 200 이고 값은 그대로다(멱등)', async () => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      const id = created.body.id as number;

      await favorite(truckId, id, { is_favorite: true }, bearer).expect(200);
      const again = await favorite(truckId, id, { is_favorite: true }, bearer);

      expect(again.status).toBe(200);
      expect(again.body.is_favorite).toBe(true);
      const off = await favorite(truckId, id, { is_favorite: false }, bearer);
      expect(off.status).toBe(200);
      expect(off.body.is_favorite).toBe(false);
    });

    it('목록에 반영되고 정렬은 그대로 등록 순이다', async () => {
      const { bearer, truckId } = await owner();
      const first = await add(truckId, happy, bearer).expect(201);
      const second = await add(truckId, park, bearer).expect(201);

      await favorite(
        truckId,
        second.body.id as number,
        { is_favorite: true },
        bearer,
      ).expect(200);
      const res = await list(truckId, bearer).expect(200);

      expect(res.body).toEqual([
        { id: first.body.id, ...happy, is_favorite: false },
        { id: second.body.id, ...park, is_favorite: true },
      ]);
    });

    it('없는 장소면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await favorite(truckId, 999, { is_favorite: true }, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('내 트럭 경로로 다른 트럭의 장소를 고치려 하면 404, 장소는 그대로다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, happy, a.bearer).expect(201);
      const id = created.body.id as number;

      const res = await favorite(
        b.truckId,
        id,
        { is_favorite: true },
        b.bearer,
      );

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(locations.locations.get(id)?.isFavorite).toBe(false);
    });

    it.each<[string, unknown]>([
      ['본문 없음', {}],
      ['is_favorite null', { is_favorite: null }],
      ['is_favorite 문자열 "true"', { is_favorite: 'true' }],
      ['is_favorite 숫자 1', { is_favorite: 1 }],
      ['is_favorite 문자열 "false"', { is_favorite: 'false' }],
    ])('%s 이면 400 BAD_REQUEST, 값을 바꾸지 않는다', async (_label, body) => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      const id = created.body.id as number;

      const res = await favorite(truckId, id, body, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      expect(locations.locations.get(id)?.isFavorite).toBe(false);
    });

    it.each(INVALID_IDS)(':locationId 가 %s 이면 400', async (locationId) => {
      const { bearer, truckId } = await owner();

      const res = await favorite(
        truckId,
        locationId,
        { is_favorite: true },
        bearer,
      );

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it('본문 검증이 소유자 확인보다 먼저다: 남의 트럭에 빈 본문이면 400', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, happy, a.bearer).expect(201);

      const res = await favorite(
        a.truckId,
        created.body.id as number,
        {},
        b.bearer,
      );

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it('DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      vi.spyOn(locations, 'setFavorite').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await favorite(
        truckId,
        created.body.id as number,
        { is_favorite: true },
        bearer,
      );

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });
  });

  describe('소유자 확인 (목록·추가·삭제·고정 공통)', () => {
    it.each(INVALID_IDS)(
      ':foodTruckId 가 %s 이면 400 BAD_REQUEST',
      async (truckId) => {
        const { bearer } = await owner();

        const results = await Promise.all([
          list(truckId, bearer),
          add(truckId, happy, bearer),
          remove(truckId, 1, bearer),
          favorite(truckId, 1, { is_favorite: true }, bearer),
        ]);

        for (const res of results) {
          expect(res.status).toBe(400);
          expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        }
        expect(locations.locations.size).toBe(0);
      },
    );

    it('앞에 0 을 붙인 내 트럭 id 는 400, 그대로 쓰면 200', async () => {
      const { bearer, truckId } = await owner();

      await list(`0${truckId}`, bearer).expect(400);
      await list(String(truckId), bearer).expect(200);
    });

    it('다른 사장님의 트럭이면 403 FORBIDDEN, 장소를 바꾸지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, happy, a.bearer).expect(201);

      const results = await Promise.all([
        list(a.truckId, b.bearer),
        add(a.truckId, park, b.bearer),
        remove(a.truckId, created.body.id as number, b.bearer),
        favorite(
          a.truckId,
          created.body.id as number,
          { is_favorite: true },
          b.bearer,
        ),
      ]);

      for (const res of results) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual(errorBody('FORBIDDEN'));
        expect(JSON.stringify(res.body)).not.toContain(happy.name);
      }
      expect([...locations.locations.values()]).toEqual([
        expect.objectContaining({
          id: created.body.id,
          ...happy,
          isFavorite: false,
        }),
      ]);
    });

    it('없는 트럭이면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();
      const missing = truckId + 100;

      const results = await Promise.all([
        list(missing, bearer),
        add(missing, happy, bearer),
        remove(missing, 1, bearer),
        favorite(missing, 1, { is_favorite: true }, bearer),
      ]);

      for (const res of results) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(errorBody('NOT_FOUND'));
      }
    });

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const results = await Promise.all([
        list(1),
        add(1, happy),
        remove(1, 1),
        favorite(1, 1, { is_favorite: true }),
      ]);

      for (const res of results) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
      }
    });

    it.each<[string, () => void]>([
      [
        '목록 조회',
        () =>
          vi
            .spyOn(locations, 'findByFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
      [
        '트럭 조회',
        () =>
          vi
            .spyOn(foodTrucks, 'findById')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
      ],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, breakIt) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, truckId } = await owner();
        breakIt();

        const res = await list(truckId, bearer);

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
      },
    );

    it('추가 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, truckId } = await owner();
      vi.spyOn(locations, 'create').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await add(truckId, happy, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
    });

    it('삭제 중 DB 오류면 500, 원문을 내보내지 않는다', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { bearer, truckId } = await owner();
      const created = await add(truckId, happy, bearer).expect(201);
      vi.spyOn(locations, 'deleteInFoodTruck').mockRejectedValueOnce(
        new Error('db down (secret detail)'),
      );

      const res = await remove(truckId, created.body.id as number, bearer);

      expect(res.status).toBe(500);
      expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
      expect(locations.locations.size).toBe(1);
    });

    it('본문 검증이 소유자 확인보다 먼저다: 남의 트럭에 빈 본문이면 400', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');

      const res = await add(a.truckId, {}, b.bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      expect(locations.locations.size).toBe(0);
    });

    it('본문 검증이 소유자 확인보다 먼저다: 없는 트럭에 빈 본문이면 400', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId + 100, {}, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      expect(locations.locations.size).toBe(0);
    });
  });

  it('GET /food-trucks/me 는 여전히 내 트럭을 돌려준다', async () => {
    const { bearer, truckId } = await owner();

    const res = await request(app.getHttpServer())
      .get('/api/v1/food-trucks/me')
      .set('Authorization', bearer);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(truckId);
  });

  it('Swagger 문서에 네 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const collection =
      res.body.paths['/api/v1/food-trucks/{foodTruckId}/locations'];
    const item =
      res.body.paths[
        '/api/v1/food-trucks/{foodTruckId}/locations/{locationId}'
      ];
    const favoriteItem =
      res.body.paths[
        '/api/v1/food-trucks/{foodTruckId}/locations/{locationId}/favorite'
      ];
    const cases: [unknown, string[]][] = [
      [collection?.get, ['200', '400', '401', '403', '404', '500']],
      [collection?.post, ['201', '400', '401', '403', '404', '500']],
      [item?.delete, ['204', '400', '401', '403', '404', '500']],
      [favoriteItem?.patch, ['200', '400', '401', '403', '404', '500']],
    ];
    for (const [operation, codes] of cases) {
      const op = operation as {
        security: unknown;
        tags: string[];
        responses: Record<string, unknown>;
      };
      expect(op).toBeDefined();
      expect(op.security).toEqual([{ bearer: [] }]);
      expect(op.tags).toEqual(['Locations']);
      expect(Object.keys(op.responses).sort()).toEqual(codes);
    }
    for (const operation of [item.delete, favoriteItem.patch]) {
      const params = (
        operation.parameters as { name: string; in: string; schema: unknown }[]
      ).filter((p) => p.in === 'path');
      expect(params).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'foodTruckId',
            schema: { type: 'integer', minimum: 1 },
          }),
          expect.objectContaining({
            name: 'locationId',
            schema: { type: 'integer', minimum: 1 },
          }),
        ]),
      );
    }
    for (const operation of [collection.get, collection.post]) {
      const pathParams = (
        operation.parameters as { name: string; in: string; schema: unknown }[]
      ).filter((p) => p.in === 'path');
      expect(pathParams).toEqual([
        expect.objectContaining({
          name: 'foodTruckId',
          schema: { type: 'integer', minimum: 1 },
        }),
      ]);
    }
    const schema = res.body.components.schemas.CreateLocationRequestDto;
    expect(schema.required).toEqual(
      expect.arrayContaining(['name', 'address', 'latitude', 'longitude']),
    );
    expect(
      res.body.components.schemas.UpdateLocationFavoriteRequestDto.required,
    ).toEqual(['is_favorite']);
    expect(res.body.components.schemas.LocationResponseDto.required).toContain(
      'is_favorite',
    );
  });
});
