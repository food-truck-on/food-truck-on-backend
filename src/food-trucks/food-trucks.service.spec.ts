import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type {
  CreateFoodTruckInput,
  FoodTruck,
  TodaySessionSummary,
  UpdateFoodTruckInput,
} from './food-truck.model.js';
import { FoodTruckOwnershipService } from './food-truck-ownership.service.js';
import {
  FoodTruckAlreadyExistsError,
  type FoodTrucksRepository,
  ShareSlugTakenError,
} from './food-trucks.repository.js';
import {
  FoodTrucksService,
  SHARE_SLUG_MAX_ATTEMPTS,
} from './food-trucks.service.js';

function foodTruck(input: CreateFoodTruckInput): FoodTruck {
  return {
    id: 1,
    ...input,
    description: input.description ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function setup(repo: {
  findByOwnerId?: FoodTrucksRepository['findByOwnerId'];
  create?: FoodTrucksRepository['create'];
  findTodaySession?: FoodTrucksRepository['findTodaySession'];
  findById?: FoodTrucksRepository['findById'];
  update?: FoodTrucksRepository['update'];
}) {
  const findByOwnerId = vi.fn(repo.findByOwnerId ?? (async () => null));
  const create = vi.fn(
    repo.create ?? (async (input: CreateFoodTruckInput) => foodTruck(input)),
  );
  const findTodaySession = vi.fn(
    repo.findTodaySession ??
      (async (): Promise<TodaySessionSummary | null> => null),
  );
  const findById = vi.fn(repo.findById ?? (async () => null));
  const update = vi.fn(repo.update ?? (async () => null));
  const config = new ConfigService({
    OAUTH_REDIRECT_URI: 'https://app.example.com/login/callback',
  }) as ConfigService<EnvironmentVariables, true>;
  const repository = {
    findByOwnerId,
    create,
    findTodaySession,
    findById,
    update,
  } as unknown as FoodTrucksRepository;
  const service = new FoodTrucksService(
    repository,
    config,
    new FoodTruckOwnershipService(repository),
  );
  return { service, findByOwnerId, create, findTodaySession, findById, update };
}

describe('FoodTrucksService.register', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('트럭을 만들고 id·name·share_url(프론트 origin + /t/slug)을 돌려준다', async () => {
    const { service, findByOwnerId, create } = setup({});

    const result = await service.register(7, '타코야끼 달인');

    expect(findByOwnerId).toHaveBeenCalledWith(7);
    expect(create).toHaveBeenCalledTimes(1);
    const input = create.mock.calls[0][0];
    expect(input.ownerId).toBe(7);
    expect(input.name).toBe('타코야끼 달인');
    expect(input.shareSlug).toMatch(/^[a-z0-9]{10}$/);
    expect(input.description).toBeNull();
    expect(result).toEqual({
      id: 1,
      name: '타코야끼 달인',
      description: null,
      shareUrl: `https://app.example.com/t/${input.shareSlug}`,
    });
  });

  it('소개글을 받으면 함께 저장하고 돌려준다', async () => {
    const { service, create } = setup({});

    const result = await service.register(7, '타코야끼 달인', '겉바속촉');

    expect(create.mock.calls[0][0].description).toBe('겉바속촉');
    expect(result.description).toBe('겉바속촉');
  });

  it('이미 트럭이 있으면 만들지 않고 409', async () => {
    const { service, create } = setup({
      findByOwnerId: async () =>
        foodTruck({ ownerId: 7, name: '기존', shareSlug: 'existing01' }),
    });

    await expect(service.register(7, '새 트럭')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('동시 등록 경쟁으로 owner 제약에 걸리면 409', async () => {
    const { service, create } = setup({
      create: async () => {
        throw new FoodTruckAlreadyExistsError();
      },
    });

    await expect(service.register(7, '트럭')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('share_slug 가 겹치면 새 슬러그로 다시 시도한다', async () => {
    let calls = 0;
    const { service, create } = setup({
      create: async (input) => {
        calls += 1;
        if (calls < SHARE_SLUG_MAX_ATTEMPTS) {
          throw new ShareSlugTakenError();
        }
        return foodTruck(input);
      },
    });

    const result = await service.register(7, '트럭');

    expect(create).toHaveBeenCalledTimes(SHARE_SLUG_MAX_ATTEMPTS);
    const slugs = create.mock.calls.map(([input]) => input.shareSlug);
    expect(new Set(slugs).size).toBe(SHARE_SLUG_MAX_ATTEMPTS);
    expect(result.shareUrl).toBe(
      `https://app.example.com/t/${slugs[slugs.length - 1]}`,
    );
  });

  it('share_slug 충돌이 3번 이어지면 500', async () => {
    const { service, create } = setup({
      create: async () => {
        throw new ShareSlugTakenError();
      },
    });

    await expect(service.register(7, '트럭')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('저장소 오류(500)는 다시 시도하지 않고 그대로 전파한다', async () => {
    const { service, create } = setup({
      create: async () => {
        throw new InternalServerErrorException();
      },
    });

    await expect(service.register(7, '트럭')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('조회 중 저장소 오류(500)는 그대로 전파한다', async () => {
    const { service, create } = setup({
      findByOwnerId: async () => {
        throw new InternalServerErrorException();
      },
    });

    await expect(service.register(7, '트럭')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});

describe('FoodTrucksService.getMine', () => {
  const existing: FoodTruck = {
    ...foodTruck({
      ownerId: 7,
      name: '타코야끼 달인',
      shareSlug: 'a1b2c3d4e5',
    }),
    id: 3,
  };
  /** KST 2026-12-08 12:00 */
  const now = new Date('2026-12-08T03:00:00.000Z');

  it('트럭이 없으면 404 이고 세션은 조회하지 않는다', async () => {
    const { service, findTodaySession } = setup({});

    const error = await service.getMine(7, now).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      '등록된 푸드트럭이 없습니다.',
    );
    expect(findTodaySession).not.toHaveBeenCalled();
  });

  it('오늘 세션이 없으면 todaySession 은 null', async () => {
    const { service, findByOwnerId, findTodaySession } = setup({
      findByOwnerId: async () => existing,
    });

    await expect(service.getMine(7, now)).resolves.toEqual({
      id: 3,
      name: '타코야끼 달인',
      description: null,
      shareUrl: 'https://app.example.com/t/a1b2c3d4e5',
      todaySession: null,
    });
    expect(findByOwnerId).toHaveBeenCalledWith(7);
    expect(findTodaySession).toHaveBeenCalledWith(3, '2026-12-08');
  });

  it('오늘 세션이 있으면 요약을 담는다', async () => {
    const session: TodaySessionSummary = {
      status: 'open',
      locationLabel: '행복아파트 정문 앞',
      menuCount: 3,
    };
    const { service } = setup({
      findByOwnerId: async () => existing,
      findTodaySession: async () => session,
    });

    const result = await service.getMine(7, now);

    expect(result.todaySession).toEqual(session);
  });

  it.each([
    ['UTC 14:59 → KST 같은 날', '2026-12-08T14:59:59.000Z', '2026-12-08'],
    ['UTC 15:00 → KST 다음 날', '2026-12-08T15:00:00.000Z', '2026-12-09'],
    ['연말 UTC 15:00 → KST 새해', '2026-12-31T15:00:00.000Z', '2027-01-01'],
  ])('오늘 날짜는 KST 로 계산한다 (%s)', async (_label, iso, expected) => {
    const { service, findTodaySession } = setup({
      findByOwnerId: async () => existing,
    });

    await service.getMine(7, new Date(iso));

    expect(findTodaySession).toHaveBeenCalledWith(3, expected);
  });

  it('세션 조회 중 저장소 오류(500)는 그대로 전파한다', async () => {
    const { service } = setup({
      findByOwnerId: async () => existing,
      findTodaySession: async () => {
        throw new InternalServerErrorException();
      },
    });

    await expect(service.getMine(7, now)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

describe('FoodTrucksService.update', () => {
  const mine: FoodTruck = {
    ...foodTruck({
      ownerId: 7,
      name: '타코야끼 달인',
      description: '예전 소개',
      shareSlug: 'a1b2c3d4e5',
    }),
    id: 3,
  };
  const change: UpdateFoodTruckInput = {
    name: '새 이름',
    description: '새 소개',
  };

  it('내 트럭이면 이름·소개글을 바꾸고, share_url 은 그대로 돌려준다', async () => {
    const { service, findById, update } = setup({
      findById: async () => mine,
      update: async (_id, input) => ({ ...mine, ...input }),
    });

    const result = await service.update(3, 7, change);

    expect(findById).toHaveBeenCalledWith(3);
    expect(update).toHaveBeenCalledWith(3, change);
    expect(result).toEqual({
      id: 3,
      name: '새 이름',
      description: '새 소개',
      shareUrl: 'https://app.example.com/t/a1b2c3d4e5',
    });
  });

  it('description 이 null 이면 null 로 바꾼다', async () => {
    const { service, update } = setup({
      findById: async () => mine,
      update: async (_id, input) => ({ ...mine, ...input }),
    });

    const result = await service.update(3, 7, {
      name: '새 이름',
      description: null,
    });

    expect(update).toHaveBeenCalledWith(3, {
      name: '새 이름',
      description: null,
    });
    expect(result.description).toBeNull();
  });

  it('트럭이 없으면 404 이고 바꾸지 않는다', async () => {
    const { service, update } = setup({ findById: async () => null });

    await expect(service.update(3, 7, change)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('다른 사장님의 트럭이면 403 이고 바꾸지 않는다', async () => {
    const { service, update } = setup({ findById: async () => mine });

    await expect(service.update(3, 8, change)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('소유자 확인 뒤 트럭이 지워져 바뀐 행이 없으면 404', async () => {
    const { service } = setup({
      findById: async () => mine,
      update: async () => null,
    });

    await expect(service.update(3, 7, change)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('저장소 오류(500)는 그대로 전파한다', async () => {
    const { service } = setup({
      findById: async () => mine,
      update: async () => {
        throw new InternalServerErrorException();
      },
    });

    await expect(service.update(3, 7, change)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});
