import {
  ConflictException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { CreateFoodTruckInput, FoodTruck } from './food-truck.model.js';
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
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function setup(repo: {
  findByOwnerId?: FoodTrucksRepository['findByOwnerId'];
  create?: FoodTrucksRepository['create'];
}) {
  const findByOwnerId = vi.fn(repo.findByOwnerId ?? (async () => null));
  const create = vi.fn(
    repo.create ?? (async (input: CreateFoodTruckInput) => foodTruck(input)),
  );
  const config = new ConfigService({
    OAUTH_REDIRECT_URI: 'https://app.example.com/login/callback',
  }) as ConfigService<EnvironmentVariables, true>;
  const service = new FoodTrucksService(
    { findByOwnerId, create } as unknown as FoodTrucksRepository,
    config,
  );
  return { service, findByOwnerId, create };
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
    expect(result).toEqual({
      id: 1,
      name: '타코야끼 달인',
      shareUrl: `https://app.example.com/t/${input.shareSlug}`,
    });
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
