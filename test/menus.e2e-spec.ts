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
import { MenusRepository } from '../src/menus/menus.repository.js';
import { UsersRepository } from '../src/users/users.repository.js';
import {
  FakeOAuthClient,
  InMemoryUsersRepository,
} from './support/auth-fakes.js';
import { InMemoryFoodTrucksRepository } from './support/food-truck-fakes.js';
import { InMemoryMenusRepository } from './support/menu-fakes.js';

/** 경로 조각. 공백 등은 인코딩해 서버가 원문 그대로 받게 한다. */
const seg = (value: number | string) => encodeURIComponent(String(value));

/** 양의 정수가 아닌 경로 파라미터 원문 */
const INVALID_IDS = ['abc', '0', '-1', '1.5', '01', '1e3', ' 1', '+1', '1.0'];

const errorBody = (code: string) => ({
  error: { code, message: expect.any(String) },
});

/** KST 2026-12-09 00:30 (UTC 로는 아직 12-08) */
const NOW = new Date('2026-12-08T15:30:00.000Z');
const TODAY = '2026-12-09';
const YESTERDAY = '2026-12-08';

const takoyaki = { name: '타코야끼 8알', price: 5000 };
const cheese = { name: '치즈 타코야끼', price: 6000 };
const editBody = { name: '타코야끼 8알', price: 5500, is_sold_out: false };

describe('Menus (e2e)', () => {
  let app: INestApplication;
  let users: InMemoryUsersRepository;
  let foodTrucks: InMemoryFoodTrucksRepository;
  let menus: InMemoryMenusRepository;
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
        `/api/v1/food-trucks/${seg(truckId)}/menus`,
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
        .post(`/api/v1/food-trucks/${seg(truckId)}/menus`)
        .send(body as object),
      authorization,
    );
  }

  function edit(
    truckId: number | string,
    menuId: number | string,
    body: unknown,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer())
        .put(`/api/v1/food-trucks/${seg(truckId)}/menus/${seg(menuId)}`)
        .send(body as object),
      authorization,
    );
  }

  function remove(
    truckId: number | string,
    menuId: number | string,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer()).delete(
        `/api/v1/food-trucks/${seg(truckId)}/menus/${seg(menuId)}`,
      ),
      authorization,
    );
  }

  function toggle(
    truckId: number | string,
    menuId: number | string,
    authorization?: string,
  ) {
    return withAuth(
      request(app.getHttpServer()).put(
        `/api/v1/food-trucks/${seg(truckId)}/menus/${seg(menuId)}/sold-out`,
      ),
      authorization,
    );
  }

  beforeAll(async () => {
    users = new InMemoryUsersRepository();
    foodTrucks = new InMemoryFoodTrucksRepository();
    menus = new InMemoryMenusRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UsersRepository)
      .useValue(users)
      .overrideProvider(FoodTrucksRepository)
      .useValue(foodTrucks)
      .overrideProvider(MenusRepository)
      .useValue(menus)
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
    // Date 만 고정한다(타이머는 실제로 두어 HTTP 요청이 멈추지 않게 한다).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    users.users.clear();
    foodTrucks.clear();
    menus.clear();
    for (const client of Object.values(oauth)) {
      client.profiles.clear();
      client.failWithServerError = false;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('GET /api/v1/food-trucks/:foodTruckId/menus', () => {
    it('메뉴가 없으면 200 빈 배열', async () => {
      const { bearer, truckId } = await owner();

      const res = await list(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('비활성 메뉴까지 등록 순으로 명세의 키만 돌려준다', async () => {
      const { bearer, truckId } = await owner();
      const first = await add(truckId, takoyaki, bearer).expect(201);
      await add(truckId, cheese, bearer).expect(201);
      menus.set(first.body.id as number, { isActive: false });

      const res = await list(truckId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          id: first.body.id,
          ...takoyaki,
          is_sold_out: false,
          is_active: false,
        },
        {
          id: expect.any(Number),
          ...cheese,
          is_sold_out: false,
          is_active: true,
        },
      ]);
      expect(res.body[0].id).toBeLessThan(res.body[1].id);
      expect(Object.keys(res.body[0]).sort()).toEqual([
        'id',
        'is_active',
        'is_sold_out',
        'name',
        'price',
      ]);
    });

    it('오늘(KST) 품절이면 true, 어제 품절이면 false 다', async () => {
      const { bearer, truckId } = await owner();
      const a = await add(truckId, takoyaki, bearer).expect(201);
      const b = await add(truckId, cheese, bearer).expect(201);
      menus.set(a.body.id as number, { soldOutDate: TODAY });
      menus.set(b.body.id as number, { soldOutDate: YESTERDAY });

      const res = await list(truckId, bearer);

      expect(res.status).toBe(200);
      expect(
        res.body.map((m: { is_sold_out: boolean }) => m.is_sold_out),
      ).toEqual([true, false]);
    });

    it('KST 자정이 지나면 품절이 저절로 풀린다', async () => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, takoyaki, bearer).expect(201);
      await edit(
        truckId,
        created.body.id as number,
        { ...takoyaki, is_sold_out: true },
        bearer,
      ).expect(200);
      // KST 2026-12-10 00:00
      vi.setSystemTime(new Date('2026-12-09T15:00:00.000Z'));
      const bearerNextDay = await login('code-2', 'kakao-owner');

      const res = await list(truckId, bearerNextDay);

      expect(res.status).toBe(200);
      expect(res.body[0].is_sold_out).toBe(false);
    });

    it('다른 트럭의 메뉴는 보이지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      await add(a.truckId, takoyaki, a.bearer).expect(201);

      const res = await list(b.truckId, b.bearer);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('POST /api/v1/food-trucks/:foodTruckId/menus', () => {
    it('201 로 품절 아님·판매 중인 메뉴를 돌려주고 저장한다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId, takoyaki, bearer);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        ...takoyaki,
        is_sold_out: false,
        is_active: true,
      });
      expect(menus.menus.get(res.body.id as number)).toMatchObject({
        foodTruckId: truckId,
        soldOutDate: null,
      });
    });

    it('name 의 앞뒤 공백을 제거해 저장하고 응답한다', async () => {
      const { bearer, truckId } = await owner();

      const res = await add(
        truckId,
        { ...takoyaki, name: '  타코야끼 8알 ' },
        bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('타코야끼 8알');
      expect(menus.menus.get(res.body.id as number)?.name).toBe('타코야끼 8알');
    });

    it('경계값(30자 이름·가격 0·10,000,000)은 받고, 같은 이름도 허용한다', async () => {
      const { bearer, truckId } = await owner();

      await add(truckId, { name: '가'.repeat(30), price: 0 }, bearer).expect(
        201,
      );
      await add(
        truckId,
        { name: '가'.repeat(30), price: 10_000_000 },
        bearer,
      ).expect(201);

      expect(menus.menus.size).toBe(2);
    });

    it('id·food_truck_id·sold_out_date 를 함께 보내도 201 이고 그 값으로 저장하지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');

      const res = await add(
        a.truckId,
        {
          ...takoyaki,
          id: 999,
          food_truck_id: b.truckId,
          sold_out_date: TODAY,
        },
        a.bearer,
      );

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        ...takoyaki,
        is_sold_out: false,
        is_active: true,
      });
      expect(res.body.id).not.toBe(999);
      expect(menus.menus.has(999)).toBe(false);
      expect(menus.menus.get(res.body.id as number)).toMatchObject({
        id: res.body.id,
        foodTruckId: a.truckId,
        soldOutDate: null,
      });
    });

    it.each<[string, unknown]>([
      ['본문 없음', {}],
      ['name 누락', { ...takoyaki, name: undefined }],
      ['name 빈 문자열', { ...takoyaki, name: '' }],
      ['name 공백만', { ...takoyaki, name: '   ' }],
      ['name 31자', { ...takoyaki, name: '가'.repeat(31) }],
      ['name 숫자', { ...takoyaki, name: 123 }],
      ['price 누락', { ...takoyaki, price: undefined }],
      ['price -1', { ...takoyaki, price: -1 }],
      ['price 1.5', { ...takoyaki, price: 1.5 }],
      ['price 문자열', { ...takoyaki, price: '5000' }],
      ['price 10,000,001', { ...takoyaki, price: 10_000_001 }],
      ['price null', { ...takoyaki, price: null }],
    ])('%s 이면 400 BAD_REQUEST, 저장하지 않는다', async (_label, body) => {
      const { bearer, truckId } = await owner();

      const res = await add(truckId, body, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      expect(menus.menus.size).toBe(0);
    });
  });

  describe('PUT /api/v1/food-trucks/:foodTruckId/menus/:menuId', () => {
    async function ownerWithMenu() {
      const owned = await owner();
      const created = await add(owned.truckId, takoyaki, owned.bearer).expect(
        201,
      );
      return { ...owned, menuId: created.body.id as number };
    }

    it('is_sold_out true 면 200 으로 오늘(KST) 품절로 고친다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();

      const res = await edit(
        truckId,
        menuId,
        { name: ' 타코야끼 8알 ', price: 5500, is_sold_out: true },
        bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: menuId,
        name: '타코야끼 8알',
        price: 5500,
        is_sold_out: true,
        is_active: true,
      });
      expect(menus.menus.get(menuId)).toMatchObject({
        price: 5500,
        soldOutDate: TODAY,
      });
    });

    it('id·food_truck_id·sold_out_date 를 함께 보내도 200 이고 그 값으로 바뀌지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);
      const menuId = created.body.id as number;

      const res = await edit(
        a.truckId,
        menuId,
        {
          ...editBody,
          id: 999,
          food_truck_id: b.truckId,
          sold_out_date: TODAY,
        },
        a.bearer,
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: menuId,
        name: editBody.name,
        price: editBody.price,
        is_sold_out: false,
        is_active: true,
      });
      expect(menus.menus.has(999)).toBe(false);
      expect(menus.menus.get(menuId)).toMatchObject({
        id: menuId,
        foodTruckId: a.truckId,
        soldOutDate: null,
        price: editBody.price,
      });
      const other = await list(b.truckId, b.bearer).expect(200);
      expect(other.body).toEqual([]);
    });

    it('is_sold_out false 면 품절을 해제한다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();
      menus.set(menuId, { soldOutDate: TODAY });

      const res = await edit(truckId, menuId, editBody, bearer);

      expect(res.status).toBe(200);
      expect(res.body.is_sold_out).toBe(false);
      expect(menus.menus.get(menuId)?.soldOutDate).toBeNull();
    });

    it('is_active false 를 보내면 판매를 멈추고, 생략하면 그 값을 유지한다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();

      const off = await edit(
        truckId,
        menuId,
        { ...editBody, is_active: false },
        bearer,
      );
      expect(off.status).toBe(200);
      expect(off.body.is_active).toBe(false);

      const kept = await edit(truckId, menuId, editBody, bearer);
      expect(kept.status).toBe(200);
      expect(kept.body.is_active).toBe(false);
      expect(menus.menus.get(menuId)?.isActive).toBe(false);

      const on = await edit(
        truckId,
        menuId,
        { ...editBody, is_active: true },
        bearer,
      );
      expect(on.body.is_active).toBe(true);
    });

    it('없는 메뉴면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await edit(truckId, 999, editBody, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('내 트럭 경로로 다른 트럭의 메뉴를 고치려 하면 404, 메뉴는 그대로다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);

      const res = await edit(
        b.truckId,
        created.body.id as number,
        { ...editBody, is_sold_out: true },
        b.bearer,
      );

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(menus.menus.get(created.body.id as number)).toMatchObject({
        ...takoyaki,
        soldOutDate: null,
      });
    });

    it.each<[string, unknown]>([
      ['본문 없음', {}],
      ['name 누락', { ...editBody, name: undefined }],
      ['name 공백만', { ...editBody, name: '  ' }],
      ['name 31자', { ...editBody, name: '가'.repeat(31) }],
      ['price 누락', { ...editBody, price: undefined }],
      ['price -1', { ...editBody, price: -1 }],
      ['price 1.5', { ...editBody, price: 1.5 }],
      ['price 문자열', { ...editBody, price: '5000' }],
      ['price 10,000,001', { ...editBody, price: 10_000_001 }],
      ['is_sold_out 누락', { ...editBody, is_sold_out: undefined }],
      ['is_sold_out 문자열', { ...editBody, is_sold_out: 'true' }],
      ['is_sold_out null', { ...editBody, is_sold_out: null }],
      ['is_active 문자열', { ...editBody, is_active: 'false' }],
      ['is_active 숫자', { ...editBody, is_active: 0 }],
      ['is_active null', { ...editBody, is_active: null }],
    ])(
      '%s 이면 400 BAD_REQUEST, 메뉴를 바꾸지 않는다',
      async (_label, body) => {
        const { bearer, truckId, menuId } = await ownerWithMenu();

        const res = await edit(truckId, menuId, body, bearer);

        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        expect(menus.menus.get(menuId)).toMatchObject({
          ...takoyaki,
          soldOutDate: null,
          isActive: true,
        });
      },
    );

    it.each(INVALID_IDS)(':menuId 가 %s 이면 400', async (menuId) => {
      const { bearer, truckId } = await owner();

      const res = await edit(truckId, menuId, editBody, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });
  });

  describe('DELETE /api/v1/food-trucks/:foodTruckId/menus/:menuId', () => {
    it('204 로 지우고 목록에서 사라진다', async () => {
      const { bearer, truckId } = await owner();
      const created = await add(truckId, takoyaki, bearer).expect(201);
      await add(truckId, cheese, bearer).expect(201);

      const res = await remove(truckId, created.body.id as number, bearer);

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      const after = await list(truckId, bearer).expect(200);
      expect(after.body).toEqual([
        {
          id: expect.any(Number),
          ...cheese,
          is_sold_out: false,
          is_active: true,
        },
      ]);
    });

    it('없는 메뉴면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await remove(truckId, 999, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('내 트럭 경로로 다른 트럭의 메뉴를 지우려 하면 404, 메뉴는 남는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);

      const res = await remove(b.truckId, created.body.id as number, b.bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(menus.menus.size).toBe(1);
    });

    it.each(INVALID_IDS)(':menuId 가 %s 이면 400', async (menuId) => {
      const { bearer, truckId } = await owner();

      const res = await remove(truckId, menuId, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });
  });

  describe('PUT /api/v1/food-trucks/:foodTruckId/menus/:menuId/sold-out', () => {
    async function ownerWithMenu() {
      const owned = await owner();
      const created = await add(owned.truckId, takoyaki, owned.bearer).expect(
        201,
      );
      return { ...owned, menuId: created.body.id as number };
    }

    it('두 번 토글하면 품절 → 해제로 돌아오고, 목록의 is_sold_out 과 같다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();

      const first = await toggle(truckId, menuId, bearer);

      expect(first.status).toBe(200);
      expect(first.body).toEqual({
        id: menuId,
        name: takoyaki.name,
        is_sold_out: true,
        sold_out_date: TODAY,
      });
      expect(menus.menus.get(menuId)?.soldOutDate).toBe(TODAY);
      const afterFirst = await list(truckId, bearer).expect(200);
      expect(afterFirst.body[0]).toMatchObject({
        id: menuId,
        is_sold_out: true,
      });

      const second = await toggle(truckId, menuId, bearer);

      expect(second.status).toBe(200);
      expect(second.body).toEqual({
        id: menuId,
        name: takoyaki.name,
        is_sold_out: false,
        sold_out_date: null,
      });
      expect(menus.menus.get(menuId)?.soldOutDate).toBeNull();
      const afterSecond = await list(truckId, bearer).expect(200);
      expect(afterSecond.body[0]).toMatchObject({
        id: menuId,
        is_sold_out: false,
      });
    });

    it('어제 품절인 메뉴는 품절 아님으로 보고 오늘 품절로 바꾼다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();
      menus.set(menuId, { soldOutDate: YESTERDAY });

      const res = await toggle(truckId, menuId, bearer);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        is_sold_out: true,
        sold_out_date: TODAY,
      });
      expect(menus.menus.get(menuId)?.soldOutDate).toBe(TODAY);
    });

    it('본문을 보내도 무시하고 토글만 한다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();

      const res = await toggle(truckId, menuId, bearer).send({
        name: '바뀐 이름',
        price: 1,
        is_sold_out: false,
        sold_out_date: '2000-01-01',
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: menuId,
        name: takoyaki.name,
        is_sold_out: true,
        sold_out_date: TODAY,
      });
      expect(menus.menus.get(menuId)).toMatchObject({
        ...takoyaki,
        soldOutDate: TODAY,
      });
    });

    it('없는 메뉴면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await toggle(truckId, 999, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('내 트럭 경로로 다른 트럭의 메뉴를 토글하려 하면 404, 메뉴는 그대로다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);

      const res = await toggle(b.truckId, created.body.id as number, b.bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
      expect(
        menus.menus.get(created.body.id as number)?.soldOutDate,
      ).toBeNull();
    });

    it('읽은 뒤 다른 요청이 먼저 품절 상태를 바꾸면 409 CONFLICT, 그 값을 덮어쓰지 않는다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();
      const read = menus.findInFoodTruck.bind(menus);
      vi.spyOn(menus, 'findInFoodTruck').mockImplementationOnce(
        async (foodTruckId, id) => {
          const snapshot = await read(foodTruckId, id);
          // 이 요청이 읽은 직후, 다른 요청이 먼저 품절로 바꾼다.
          menus.set(id, { soldOutDate: TODAY });
          return snapshot;
        },
      );

      const res = await toggle(truckId, menuId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('CONFLICT'));
      expect(res.body.error.message).toBe(
        '메뉴 상태가 동시에 바뀌었습니다. 다시 시도해 주세요.',
      );
      expect(menus.menus.get(menuId)?.soldOutDate).toBe(TODAY);
    });

    it('읽은 뒤 메뉴가 지워지면 409 CONFLICT, 목록에도 없다', async () => {
      const { bearer, truckId, menuId } = await ownerWithMenu();
      const read = menus.findInFoodTruck.bind(menus);
      vi.spyOn(menus, 'findInFoodTruck').mockImplementationOnce(
        async (foodTruckId, id) => {
          const snapshot = await read(foodTruckId, id);
          // 이 요청이 읽은 직후, 다른 요청이 메뉴를 지운다.
          menus.menus.delete(id);
          return snapshot;
        },
      );

      const res = await toggle(truckId, menuId, bearer);

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('CONFLICT'));
      expect(menus.menus.has(menuId)).toBe(false);
      const after = await list(truckId, bearer).expect(200);
      expect(after.body).toEqual([]);
    });

    it.each(INVALID_IDS)(':menuId 가 %s 이면 400', async (menuId) => {
      const { bearer, truckId } = await owner();

      const res = await toggle(truckId, menuId, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it.each(INVALID_IDS)(':foodTruckId 가 %s 이면 400', async (truckId) => {
      const { bearer } = await owner();

      const res = await toggle(truckId, 1, bearer);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(errorBody('BAD_REQUEST'));
    });

    it('다른 사장님의 트럭이면 403 FORBIDDEN, 메뉴를 바꾸지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);
      const menuId = created.body.id as number;

      const res = await toggle(a.truckId, menuId, b.bearer);

      expect(res.status).toBe(403);
      expect(res.body).toEqual(errorBody('FORBIDDEN'));
      expect(JSON.stringify(res.body)).not.toContain(takoyaki.name);
      expect(menus.menus.get(menuId)?.soldOutDate).toBeNull();
    });

    it('없는 트럭이면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();

      const res = await toggle(truckId + 100, 1, bearer);

      expect(res.status).toBe(404);
      expect(res.body).toEqual(errorBody('NOT_FOUND'));
    });

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const res = await toggle(1, 1);

      expect(res.status).toBe(401);
      expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
    });

    it.each<[string, 'findInFoodTruck' | 'toggleSoldOut']>([
      ['메뉴 조회', 'findInFoodTruck'],
      ['품절 갱신', 'toggleSoldOut'],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, method) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, truckId, menuId } = await ownerWithMenu();
        vi.spyOn(menus, method).mockRejectedValueOnce(
          new Error('db down (secret detail)'),
        );

        const res = await toggle(truckId, menuId, bearer);

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
        expect(menus.menus.get(menuId)?.soldOutDate).toBeNull();
      },
    );
  });

  describe('소유자 확인 (목록·추가·수정·삭제 공통)', () => {
    it.each(INVALID_IDS)(
      ':foodTruckId 가 %s 이면 400 BAD_REQUEST',
      async (truckId) => {
        const { bearer } = await owner();

        const results = await Promise.all([
          list(truckId, bearer),
          add(truckId, takoyaki, bearer),
          edit(truckId, 1, editBody, bearer),
          remove(truckId, 1, bearer),
        ]);

        for (const res of results) {
          expect(res.status).toBe(400);
          expect(res.body).toEqual(errorBody('BAD_REQUEST'));
        }
        expect(menus.menus.size).toBe(0);
      },
    );

    it('다른 사장님의 트럭이면 403 FORBIDDEN, 메뉴를 바꾸지 않는다', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');
      const created = await add(a.truckId, takoyaki, a.bearer).expect(201);
      const menuId = created.body.id as number;

      const results = await Promise.all([
        list(a.truckId, b.bearer),
        add(a.truckId, cheese, b.bearer),
        edit(a.truckId, menuId, { ...editBody, is_sold_out: true }, b.bearer),
        remove(a.truckId, menuId, b.bearer),
      ]);

      for (const res of results) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual(errorBody('FORBIDDEN'));
        expect(JSON.stringify(res.body)).not.toContain(takoyaki.name);
      }
      expect([...menus.menus.values()]).toEqual([
        expect.objectContaining({
          id: menuId,
          ...takoyaki,
          soldOutDate: null,
          isActive: true,
        }),
      ]);
    });

    it('없는 트럭이면 404 NOT_FOUND', async () => {
      const { bearer, truckId } = await owner();
      const missing = truckId + 100;

      const results = await Promise.all([
        list(missing, bearer),
        add(missing, takoyaki, bearer),
        edit(missing, 1, editBody, bearer),
        remove(missing, 1, bearer),
      ]);

      for (const res of results) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(errorBody('NOT_FOUND'));
      }
    });

    it('Authorization 헤더가 없으면 401 UNAUTHORIZED', async () => {
      const results = await Promise.all([
        list(1),
        add(1, takoyaki),
        edit(1, 1, editBody),
        remove(1, 1),
      ]);

      for (const res of results) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual(errorBody('UNAUTHORIZED'));
      }
    });

    it('본문 검증이 소유자 확인보다 먼저다: 남의 트럭·없는 트럭에 잘못된 본문이면 400', async () => {
      const a = await owner('code-a', 'owner-a');
      const b = await owner('code-b', 'owner-b');

      const results = await Promise.all([
        add(a.truckId, {}, b.bearer),
        edit(a.truckId, 1, {}, b.bearer),
        add(b.truckId + 100, {}, b.bearer),
        edit(b.truckId + 100, 1, {}, b.bearer),
      ]);

      for (const res of results) {
        expect(res.status).toBe(400);
        expect(res.body).toEqual(errorBody('BAD_REQUEST'));
      }
      expect(menus.menus.size).toBe(0);
    });

    it.each<
      [
        string,
        () => void,
        (truckId: number, menuId: number, bearer: string) => request.Test,
      ]
    >([
      [
        '목록 조회',
        () =>
          vi
            .spyOn(menus, 'findByFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
        (truckId, _menuId, bearer) => list(truckId, bearer),
      ],
      [
        '트럭 조회',
        () =>
          vi
            .spyOn(foodTrucks, 'findById')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
        (truckId, _menuId, bearer) => list(truckId, bearer),
      ],
      [
        '추가',
        () =>
          vi
            .spyOn(menus, 'create')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
        (truckId, _menuId, bearer) => add(truckId, cheese, bearer),
      ],
      [
        '수정',
        () =>
          vi
            .spyOn(menus, 'updateInFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
        (truckId, menuId, bearer) => edit(truckId, menuId, editBody, bearer),
      ],
      [
        '삭제',
        () =>
          vi
            .spyOn(menus, 'deleteInFoodTruck')
            .mockRejectedValueOnce(new Error('db down (secret detail)')),
        (truckId, menuId, bearer) => remove(truckId, menuId, bearer),
      ],
    ])(
      '%s 중 DB 오류면 500, 원문을 내보내지 않는다',
      async (_label, breakIt, call) => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { bearer, truckId } = await owner();
        const created = await add(truckId, takoyaki, bearer).expect(201);
        breakIt();

        const res = await call(truckId, created.body.id as number, bearer);

        expect(res.status).toBe(500);
        expect(res.body).toEqual(errorBody('INTERNAL_SERVER_ERROR'));
        expect(JSON.stringify(res.body)).not.toContain('secret detail');
        expect(menus.menus.get(created.body.id as number)).toMatchObject(
          takoyaki,
        );
      },
    );
  });

  it('Swagger 문서에 네 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const collection =
      res.body.paths['/api/v1/food-trucks/{foodTruckId}/menus'];
    const item =
      res.body.paths['/api/v1/food-trucks/{foodTruckId}/menus/{menuId}'];
    const cases: [unknown, string[]][] = [
      [collection?.get, ['200', '400', '401', '403', '404', '500']],
      [collection?.post, ['201', '400', '401', '403', '404', '500']],
      [item?.put, ['200', '400', '401', '403', '404', '500']],
      [item?.delete, ['204', '400', '401', '403', '404', '500']],
    ];
    for (const [operation, codes] of cases) {
      const op = operation as {
        security: unknown;
        tags: string[];
        responses: Record<string, unknown>;
      };
      expect(op).toBeDefined();
      expect(op.security).toEqual([{ bearer: [] }]);
      expect(op.tags).toEqual(['Menus']);
      expect(Object.keys(op.responses).sort()).toEqual(codes);
    }
    for (const operation of [item.put, item.delete]) {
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
            name: 'menuId',
            schema: { type: 'integer', minimum: 1 },
          }),
        ]),
      );
    }
    const schemas = res.body.components.schemas;
    expect(schemas.CreateMenuRequestDto.required).toEqual(
      expect.arrayContaining(['name', 'price']),
    );
    expect(schemas.UpdateMenuRequestDto.required).toEqual(
      expect.arrayContaining(['name', 'price', 'is_sold_out']),
    );
    expect(schemas.UpdateMenuRequestDto.required).not.toContain('is_active');
    expect(Object.keys(schemas.MenuResponseDto.properties).sort()).toEqual([
      'id',
      'is_active',
      'is_sold_out',
      'name',
      'price',
    ]);
  });

  it('Swagger 문서에 품절 토글 경로가 Bearer 인증과 명세의 응답 코드로 있다', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json');

    expect(res.status).toBe(200);
    const op =
      res.body.paths[
        '/api/v1/food-trucks/{foodTruckId}/menus/{menuId}/sold-out'
      ]?.put;
    expect(op).toBeDefined();
    expect(op.security).toEqual([{ bearer: [] }]);
    expect(op.tags).toEqual(['Menus']);
    expect(op.requestBody).toBeUndefined();
    expect(Object.keys(op.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '409',
      '500',
    ]);
    const params = (
      op.parameters as { name: string; in: string; schema: unknown }[]
    ).filter((p) => p.in === 'path');
    expect(params).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'foodTruckId',
          schema: { type: 'integer', minimum: 1 },
        }),
        expect.objectContaining({
          name: 'menuId',
          schema: { type: 'integer', minimum: 1 },
        }),
      ]),
    );
    const schema = res.body.components.schemas.MenuSoldOutResponseDto;
    expect(Object.keys(schema.properties).sort()).toEqual([
      'id',
      'is_sold_out',
      'name',
      'sold_out_date',
    ]);
    expect(schema.properties.sold_out_date).toMatchObject({
      type: 'string',
      nullable: true,
    });
  });
});
