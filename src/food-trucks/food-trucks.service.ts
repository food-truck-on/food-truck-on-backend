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
import type { FoodTruck, TodaySessionSummary } from './food-truck.model.js';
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
  ) {}

  /**
   * 푸드트럭 등록 (FOOD-TRUCK-2). 사장님 1명당 1대.
   * - 이미 트럭이 있으면 409. 동시 등록 경쟁(owner unique 위반)도 409.
   * - share_slug 가 겹치면 새 슬러그로 최대 3번까지 시도하고, 그래도 겹치면 500.
   * @param name 앞뒤 공백을 제거한 이름(DTO 가 처리)
   */
  async register(ownerId: number, name: string): Promise<RegisteredFoodTruck> {
    const existing = await this.foodTrucks.findByOwnerId(ownerId);
    if (existing) {
      throw new ConflictException(ALREADY_REGISTERED_MESSAGE);
    }

    for (let attempt = 1; attempt <= SHARE_SLUG_MAX_ATTEMPTS; attempt += 1) {
      try {
        const created = await this.foodTrucks.create({
          ownerId,
          name,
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

  private toRegistered(foodTruck: FoodTruck): RegisteredFoodTruck {
    return {
      id: foodTruck.id,
      name: foodTruck.name,
      shareUrl: buildShareUrl(
        this.config.get('OAUTH_REDIRECT_URI', { infer: true }),
        foodTruck.shareSlug,
      ),
    };
  }
}
