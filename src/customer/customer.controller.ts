import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { CustomerService } from './customer.service.js';
import { FoodTruckDetailQueryDto } from './dto/food-truck-detail-query.dto.js';
import { FoodTruckDetailResponseDto } from './dto/food-truck-detail-response.dto.js';
import { NearbyFoodTrucksQueryDto } from './dto/nearby-food-trucks-query.dto.js';
import { NearbyFoodTrucksResponseDto } from './dto/nearby-food-trucks-response.dto.js';

/** 429 응답 Swagger 표시 (두 엔드포인트 공통) */
const TOO_MANY_REQUESTS_RESPONSE = {
  type: ErrorResponseDto,
  description:
    '요청 수 제한 초과: IP 당 1분 CUSTOMER_RATE_LIMIT_PER_MINUTE 회(기본 60, nearby·상세 합산). code TOO_MANY_REQUESTS',
  headers: {
    'Retry-After': {
      description: '다시 요청할 수 있을 때까지 남은 초',
      schema: { type: 'integer' },
    },
  },
} as const;

/**
 * 손님 화면 API. 인증이 필요 없다(인증 가드 없음).
 * 공개 API 라 ThrottlerGuard 로 IP 당 요청 수를 제한한다(설정은 CustomerModule).
 */
@ApiTags('Customer')
@UseGuards(ThrottlerGuard)
@Controller()
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  // 라우트 순서: `nearby` 를 `:shareSlug` 보다 먼저 선언해야 `food-trucks/nearby` 가 상세로 가지 않는다.
  // 'nearby' 라는 슬러그의 트럭은 서버가 만들 수 없다(서버는 소문자+숫자 10자, 시드는 `seed-{키}`).
  @Get('customer/food-trucks/nearby')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '내 주변 푸드트럭 목록 조회 (CUSTOMER-1)',
    description:
      '인증 불필요. 오늘(KST) 세션이 preparing·open 이고 위치(좌표)가 설정된 트럭 중 (lat, lng) 에서 radius(m) 안의 트럭을 거리 오름차순(같으면 트럭 id 오름차순)으로 돌려준다. 반경 안 트럭이 200개를 넘으면 가까운 200개만 food_trucks 에 담고, total·open_count 는 반경 안 전체 기준이다. 검색 상자 안 후보가 999개를 넘으면 일부가 빠질 수 있다(경고 로그).',
  })
  @ApiOkResponse({
    type: NearbyFoodTrucksResponseDto,
    description: '조회 완료 (없으면 빈 목록)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'lat·lng 가 없거나 10진수가 아니거나 범위를 벗어남, radius 가 100~5000 정수가 아님',
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async findNearby(
    @Query() query: NearbyFoodTrucksQueryDto,
  ): Promise<NearbyFoodTrucksResponseDto> {
    const view = await this.customerService.findNearby({
      lat: query.lat,
      lng: query.lng,
      radius: query.radius,
    });
    return {
      total: view.total,
      open_count: view.openCount,
      food_trucks: view.foodTrucks.map((truck) => ({
        id: truck.id,
        share_slug: truck.shareSlug,
        name: truck.name,
        status: truck.status,
        location_label: truck.locationLabel,
        open_time: truck.openTime,
        close_time: truck.closeTime,
        distance_m: truck.distanceM,
        latitude: truck.latitude,
        longitude: truck.longitude,
      })),
    };
  }

  @Get('customer/food-trucks/:shareSlug')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '공유 링크 푸드트럭 상세 조회 (CUSTOMER-2)',
    description:
      '인증 불필요. 공유 슬러그로 트럭과 오늘(KST) 영업 정보·메뉴를 돌려준다. 오늘 세션이 없거나 위치(좌표)를 정하지 않았으면 status·location_label·open_time·close_time·distance_m·latitude·longitude 는 null. distance_m 은 lat·lng 를 둘 다 보냈을 때만 계산한다. 메뉴는 세션이 없거나 preparing 이면 판매 중 메뉴, open·closed 면 오픈 때 저장한 세션 메뉴(이름·가격은 그때 값)이며 is_sold_out 은 오늘(KST) 기준이다.',
  })
  @ApiParam({
    name: 'shareSlug',
    type: String,
    example: 'a1b2c3d4e5',
    description:
      '트럭의 공유 식별자(share_slug). 소문자·숫자·하이픈 1~64자, 아니면 404',
  })
  @ApiOkResponse({ type: FoodTruckDetailResponseDto, description: '조회 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'lat·lng 중 하나만 보냄, 10진수가 아니거나 범위를 벗어남',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '그 슬러그의 푸드트럭이 없음(형식이 틀린 슬러그 포함)',
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async findByShareSlug(
    @Param('shareSlug') shareSlug: string,
    @Query() query: FoodTruckDetailQueryDto,
  ): Promise<FoodTruckDetailResponseDto> {
    // DTO 가 lat·lng 를 둘 다 받거나 둘 다 없는 경우만 통과시킨다.
    const location =
      query.lat !== undefined && query.lng !== undefined
        ? { latitude: query.lat, longitude: query.lng }
        : null;
    const view = await this.customerService.findByShareSlug(
      shareSlug,
      location,
    );
    return {
      id: view.id,
      name: view.name,
      status: view.status,
      location_label: view.locationLabel,
      open_time: view.openTime,
      close_time: view.closeTime,
      distance_m: view.distanceM,
      latitude: view.latitude,
      longitude: view.longitude,
      menus: view.menus.map((menu) => ({
        id: menu.id,
        name: menu.name,
        price: menu.price,
        is_sold_out: menu.isSoldOut,
      })),
    };
  }
}
