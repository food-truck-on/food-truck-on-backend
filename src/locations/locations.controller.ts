import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  type ApiParamOptions,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { PositiveIntParam } from '../common/decorators/positive-int-param.decorator.js';
import type { User } from '../users/user.model.js';
import { CreateLocationRequestDto } from './dto/create-location-request.dto.js';
import { LocationResponseDto } from './dto/location-response.dto.js';
import { UpdateLocationFavoriteRequestDto } from './dto/update-location-favorite-request.dto.js';
import type { Location } from './location.model.js';
import { LocationsService } from './locations.service.js';

const UNAUTHORIZED_DESCRIPTION = 'access_token 이 없거나 만료·무효';
const FORBIDDEN_DESCRIPTION = '다른 사장님의 푸드트럭';
const INTERNAL_DESCRIPTION = '서버 내부 오류 (DB 오류 등)';
const FOOD_TRUCK_ID_PARAM = {
  name: 'foodTruckId',
  schema: { type: 'integer', minimum: 1 },
  description: '푸드트럭 id (양의 정수)',
} satisfies ApiParamOptions;
const LOCATION_ID_PARAM = {
  name: 'locationId',
  schema: { type: 'integer', minimum: 1 },
  description: '장소 id (양의 정수)',
} satisfies ApiParamOptions;

function toResponse(location: Location): LocationResponseDto {
  return {
    id: location.id,
    name: location.name,
    address: location.address,
    latitude: location.latitude,
    longitude: location.longitude,
    is_favorite: location.isFavorite,
  };
}

@ApiTags('Locations')
@ApiBearerAuth()
@ApiParam(FOOD_TRUCK_ID_PARAM)
@UseGuards(JwtAuthGuard)
@Controller('food-trucks/:foodTruckId/locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '자주 가는 장소 목록 조회 (LOCATION-1)',
    description: '내 푸드트럭의 장소를 등록 순으로 돌려준다. 없으면 빈 배열.',
  })
  @ApiOkResponse({ type: LocationResponseDto, isArray: true })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'foodTruckId 가 양의 정수가 아님',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: FORBIDDEN_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '푸드트럭이 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async list(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
  ): Promise<LocationResponseDto[]> {
    const locations = await this.locationsService.list(foodTruckId, user.id);
    return locations.map(toResponse);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: '자주 가는 장소 추가 (LOCATION-2)',
    description:
      'name(1~30자)·address(1~100자)는 앞뒤 공백을 제거해 저장한다. latitude(-90~90)·longitude(-180~180)는 숫자이며 소수 7자리로 저장된 값을 돌려준다.',
  })
  @ApiCreatedResponse({ type: LocationResponseDto, description: '추가 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'foodTruckId 가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: FORBIDDEN_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '푸드트럭이 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async add(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @Body() body: CreateLocationRequestDto,
  ): Promise<LocationResponseDto> {
    const location = await this.locationsService.add(foodTruckId, user.id, {
      name: body.name,
      address: body.address,
      latitude: body.latitude,
      longitude: body.longitude,
    });
    return toResponse(location);
  }

  @Delete(':locationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '자주 가는 장소 삭제 (LOCATION-3)',
    description:
      '이 장소를 쓰던 영업 세션은 location_id 만 비워지고 위치 이름·좌표는 남는다.',
  })
  @ApiParam(LOCATION_ID_PARAM)
  @ApiNoContentResponse({ description: '삭제 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'foodTruckId·locationId 가 양의 정수가 아님',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: FORBIDDEN_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '푸드트럭이 없거나, 그 트럭의 장소가 아니거나 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async remove(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @PositiveIntParam('locationId')
    locationId: number,
  ): Promise<void> {
    await this.locationsService.remove(foodTruckId, user.id, locationId);
  }

  @Patch(':locationId/favorite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '자주 가는 장소 고정 토글 (LOCATION-5)',
    description:
      '장소를 목록 맨 위에 고정(true)하거나 해제(false)한다. 같은 값으로 다시 보내도 200 이다(멱등). 바뀐 장소 전체를 돌려준다.',
  })
  @ApiParam(LOCATION_ID_PARAM)
  @ApiOkResponse({ type: LocationResponseDto, description: '변경 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'foodTruckId·locationId 가 양의 정수가 아니거나, is_favorite 가 없거나 boolean 이 아님',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: FORBIDDEN_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '푸드트럭이 없거나, 그 트럭의 장소가 아니거나 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async setFavorite(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @PositiveIntParam('locationId')
    locationId: number,
    @Body() body: UpdateLocationFavoriteRequestDto,
  ): Promise<LocationResponseDto> {
    const location = await this.locationsService.setFavorite(
      foodTruckId,
      user.id,
      locationId,
      body.is_favorite,
    );
    return toResponse(location);
  }
}
