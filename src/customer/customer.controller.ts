import { Controller, Get, HttpCode, HttpStatus, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiInternalServerErrorResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { CustomerService } from './customer.service.js';
import { NearbyFoodTrucksQueryDto } from './dto/nearby-food-trucks-query.dto.js';
import { NearbyFoodTrucksResponseDto } from './dto/nearby-food-trucks-response.dto.js';

/** 손님 화면 API. 인증이 필요 없다(가드 없음). */
@ApiTags('Customer')
@Controller()
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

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
}
