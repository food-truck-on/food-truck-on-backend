import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { todayKst } from '../common/time/kst.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type {
  FoodTruck,
  TodaySessionSummary,
  UpdateFoodTruckInput,
} from './food-truck.model.js';
import {
  FOOD_TRUCK_NOT_FOUND_MESSAGE,
  FoodTruckOwnershipService,
} from './food-truck-ownership.service.js';
import {
  FoodTruckAlreadyExistsError,
  FoodTrucksRepository,
  ShareSlugTakenError,
} from './food-trucks.repository.js';
import { buildShareUrl, generateShareSlug } from './share-url.js';

/** share_slug 충돌 시 새 슬러그로 시도하는 최대 횟수(첫 시도 포함) */
export const SHARE_SLUG_MAX_ATTEMPTS = 3;

const ALREADY_REGISTERED_MESSAGE = '이미 등록된 푸드트럭이 있습니다.';
const NOT_REGISTERED_MESSAGE = '등록된 푸드트럭이 없습니다.';

/** 등록 결과. 응답에 필요한 값만 담는다. */
export interface RegisteredFoodTruck {
  id: number;
  name: string;
  /** 소개글. 없으면 null */
  description: string | null;
  shareUrl: string;
}

/** 내 푸드트럭 조회 결과 (FOOD-TRUCK-1) */
export interface MyFoodTruck extends RegisteredFoodTruck {
  /** 오늘(KST) 세션이 없으면 null */
  todaySession: TodaySessionSummary | null;
}

@Injectable()
export class FoodTrucksService {
  private readonly logger = new Logger(FoodTrucksService.name);

  constructor(
    private readonly foodTrucks: FoodTrucksRepository,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly ownership: FoodTruckOwnershipService,
  ) {}

  /**
   * 푸드트럭 등록 (FOOD-TRUCK-2). 사장님 1명당 1대.
   * - 이미 트럭이 있으면 409. 동시 등록 경쟁(owner unique 위반)도 409.
   * - share_slug 가 겹치면 새 슬러그로 최대 3번까지 시도하고, 그래도 겹치면 500.
   * @param name 앞뒤 공백을 제거한 이름(DTO 가 처리)
   * @param description 앞뒤 공백을 제거한 소개글. 없으면 null(DTO 가 빈 문자열을 null 로 바꾼다)
   */
  async register(
    ownerId: number,
    name: string,
    description: string | null = null,
  ): Promise<RegisteredFoodTruck> {
    const existing = await this.foodTrucks.findByOwnerId(ownerId);
    if (existing) {
      throw new ConflictException(ALREADY_REGISTERED_MESSAGE);
    }

    for (let attempt = 1; attempt <= SHARE_SLUG_MAX_ATTEMPTS; attempt += 1) {
      try {
        const created = await this.foodTrucks.create({
          ownerId,
          name,
          description,
          shareSlug: generateShareSlug(),
        });
        return this.toRegistered(created);
      } catch (error) {
        if (error instanceof FoodTruckAlreadyExistsError) {
          throw new ConflictException(ALREADY_REGISTERED_MESSAGE);
        }
        if (!(error instanceof ShareSlugTakenError)) {
          throw error;
        }
      }
    }

    this.logger.error(
      `food_trucks.register: share_slug 충돌이 ${SHARE_SLUG_MAX_ATTEMPTS}번 이어짐`,
    );
    throw new InternalServerErrorException();
  }

  /**
   * 내 푸드트럭 조회 (FOOD-TRUCK-1).
   * - 트럭이 없으면 404.
   * - 오늘(KST) 세션이 없으면 todaySession 은 null.
   * @param now 오늘 날짜 계산에 쓰는 현재 시각(테스트에서 고정한다)
   */
  async getMine(ownerId: number, now: Date = new Date()): Promise<MyFoodTruck> {
    const foodTruck = await this.foodTrucks.findByOwnerId(ownerId);
    if (!foodTruck) {
      throw new NotFoundException(NOT_REGISTERED_MESSAGE);
    }
    const todaySession = await this.foodTrucks.findTodaySession(
      foodTruck.id,
      todayKst(now),
    );
    return { ...this.toRegistered(foodTruck), todaySession };
  }

  /**
   * 푸드트럭 이름·소개글 수정 (FOOD-TRUCK-3). share_slug(공유 주소)는 바꾸지 않는다.
   * - 트럭이 없으면 404, 다른 사장님의 트럭이면 403 (FoodTruckOwnershipService).
   * - 소유자 확인 뒤 트럭이 지워져 바꾼 행이 없으면 404.
   * @param input 앞뒤 공백을 제거한 이름·소개글(DTO 가 처리). description 이 null 이면 소개글을 지운다.
   */
  async update(
    foodTruckId: number,
    ownerId: number,
    input: UpdateFoodTruckInput,
  ): Promise<RegisteredFoodTruck> {
    await this.ownership.assertOwned(foodTruckId, ownerId);
    const updated = await this.foodTrucks.update(foodTruckId, {
      name: input.name,
      description: input.description,
    });
    if (!updated) {
      throw new NotFoundException(FOOD_TRUCK_NOT_FOUND_MESSAGE);
    }
    return this.toRegistered(updated);
  }

  private toRegistered(foodTruck: FoodTruck): RegisteredFoodTruck {
    return {
      id: foodTruck.id,
      name: foodTruck.name,
      description: foodTruck.description,
      shareUrl: buildShareUrl(
        this.config.get('OAUTH_REDIRECT_URI', { infer: true }),
        foodTruck.shareSlug,
      ),
    };
  }
}
