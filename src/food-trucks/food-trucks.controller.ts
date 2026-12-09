import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PositiveIntParam } from '../common/decorators/positive-int-param.decorator.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import type { User } from '../users/user.model.js';
import { CreateFoodTruckRequestDto } from './dto/create-food-truck-request.dto.js';
import { FoodTruckResponseDto } from './dto/food-truck-response.dto.js';
import { MyFoodTruckResponseDto } from './dto/my-food-truck-response.dto.js';
import { UpdateFoodTruckRequestDto } from './dto/update-food-truck-request.dto.js';
import {
  FoodTrucksService,
  type RegisteredFoodTruck,
} from './food-trucks.service.js';

function toResponse(foodTruck: RegisteredFoodTruck): FoodTruckResponseDto {
  return {
    id: foodTruck.id,
    name: foodTruck.name,
    description: foodTruck.description,
    share_url: foodTruck.shareUrl,
  };
}

@ApiTags('FoodTrucks')
@Controller('food-trucks')
export class FoodTrucksController {
  constructor(private readonly foodTrucksService: FoodTrucksService) {}

  // 정적 경로 'me' 는 이후 추가될 '/food-trucks/:foodTruckId' 보다 먼저 선언해야 한다.
  // (Express 는 선언 순서대로 매칭하므로 뒤에 두면 'me' 가 :foodTruckId 로 잡힌다.)
  @Get('me')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 푸드트럭 조회 (FOOD-TRUCK-1)',
    description:
      '현재 사장님의 푸드트럭과 오늘(KST) 영업 세션 요약을 돌려준다. 오늘 세션이 없으면 today_session 은 null.',
  })
  @ApiOkResponse({ type: MyFoodTruckResponseDto, description: '조회 성공' })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'access_token 이 없거나 만료·무효',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '등록한 푸드트럭이 없음 (프론트는 등록 화면으로 보낸다)',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async getMine(@CurrentUser() user: User): Promise<MyFoodTruckResponseDto> {
    const mine = await this.foodTrucksService.getMine(user.id);
    return {
      id: mine.id,
      name: mine.name,
      description: mine.description,
      share_url: mine.shareUrl,
      today_session: mine.todaySession
        ? {
            status: mine.todaySession.status,
            location_label: mine.todaySession.locationLabel,
            menu_count: mine.todaySession.menuCount,
          }
        : null,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '푸드트럭 등록 (FOOD-TRUCK-2)',
    description:
      '현재 사장님의 푸드트럭을 등록한다. 사장님 1명당 1대만 등록할 수 있다. name 은 앞뒤 공백을 제거한 뒤 1~30자. description(선택)은 앞뒤 공백을 제거한 뒤 0~200자이며 빈 문자열·null·생략이면 null 로 저장한다. share_url 은 프론트 origin + /t/{share_slug}.',
  })
  @ApiCreatedResponse({ type: FoodTruckResponseDto, description: '등록 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'name 이 없거나 문자열이 아니거나, 앞뒤 공백 제거 후 비어 있거나 30자 초과. description 이 문자열·null 이 아니거나 앞뒤 공백 제거 후 200자 초과',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'access_token 이 없거나 만료·무효',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: '이미 등록한 푸드트럭이 있음 (사장님 1명당 1대)',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async register(
    @CurrentUser() user: User,
    @Body() body: CreateFoodTruckRequestDto,
  ): Promise<FoodTruckResponseDto> {
    const registered = await this.foodTrucksService.register(
      user.id,
      body.name,
      body.description ?? null,
    );
    return toResponse(registered);
  }

  @Put(':foodTruckId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '푸드트럭 이름·소개글 수정 (FOOD-TRUCK-3)',
    description:
      '내 푸드트럭의 name·description 을 바꾼다. 규칙은 등록(FOOD-TRUCK-2)과 같다. PUT 이므로 description 을 생략하면 null(소개글 없음)로 저장한다. share_url(공유 주소)은 바뀌지 않는다.',
  })
  @ApiParam({
    name: 'foodTruckId',
    schema: { type: 'integer', minimum: 1 },
    description: '푸드트럭 id (양의 정수)',
  })
  @ApiOkResponse({ type: FoodTruckResponseDto, description: '수정 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'foodTruckId 가 양의 정수가 아니거나, name·description 이 등록과 같은 규칙을 벗어남',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'access_token 이 없거나 만료·무효',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: '다른 사장님의 푸드트럭',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '푸드트럭이 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async update(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @Body() body: UpdateFoodTruckRequestDto,
  ): Promise<FoodTruckResponseDto> {
    const updated = await this.foodTrucksService.update(foodTruckId, user.id, {
      name: body.name,
      description: body.description ?? null,
    });
    return toResponse(updated);
  }
}
