import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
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
import { SessionLocationResponseDto } from './dto/session-location-response.dto.js';
import { TodaySessionResponseDto } from './dto/today-session-response.dto.js';
import { UpdateSessionLocationRequestDto } from './dto/update-session-location-request.dto.js';
import { SessionsService } from './sessions.service.js';

const FOOD_TRUCK_ID_PARAM = {
  name: 'foodTruckId',
  schema: { type: 'integer', minimum: 1 },
  description: '푸드트럭 id (양의 정수)',
} satisfies ApiParamOptions;
const SESSION_ID_PARAM = {
  name: 'sessionId',
  schema: { type: 'integer', minimum: 1 },
  description: '영업 세션 id (양의 정수)',
} satisfies ApiParamOptions;

@ApiTags('Sessions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class SessionsController {
  constructor(private readonly sessionsService: SessionsService) {}

  @Get('food-trucks/:foodTruckId/sessions/today')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '오늘의 세션 조회 혹은 생성 (STORE-SESSION-1)',
    description:
      '오늘(KST) 세션이 있으면 돌려주고, 없으면 preparing 으로 만들어 돌려준다. menus 는 preparing 이면 판매 중 메뉴, open·closed 면 세션 메뉴 스냅샷(id 오름차순)이고 menu_count 는 그 개수다.',
  })
  @ApiParam(FOOD_TRUCK_ID_PARAM)
  @ApiOkResponse({
    type: TodaySessionResponseDto,
    description: '조회·생성 완료',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'foodTruckId 가 양의 정수가 아님',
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
  async getToday(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
  ): Promise<TodaySessionResponseDto> {
    const session = await this.sessionsService.getToday(foodTruckId, user.id);
    return {
      id: session.id,
      date: session.date,
      status: session.status,
      location_label: session.locationLabel,
      menu_count: session.menuCount,
      menus: session.menus.map((menu) => ({ id: menu.id, name: menu.name })),
    };
  }

  @Put('sessions/:sessionId/location')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '오늘 세션 위치 설정 (LOCATION-4)',
    description:
      'preparing·open 세션의 위치·영업 시간을 바꾼다. location_id 를 주면 그 트럭의 장소여야 하고, 좌표·이름은 본문 값을 저장한다. open_time·close_time 은 생략하면 기존 값 유지, null 이면 비운다.',
  })
  @ApiParam(SESSION_ID_PARAM)
  @ApiOkResponse({
    type: SessionLocationResponseDto,
    description: '설정 완료',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'sessionId 가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'access_token 이 없거나 만료·무효',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: '다른 사장님 트럭의 세션',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '세션이 없거나, location_id 가 그 트럭의 장소가 아니거나 없음',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: '영업이 종료된(closed) 세션, 또는 확인 뒤 다른 요청이 먼저 영업을 종료함',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async setLocation(
    @CurrentUser() user: User,
    @PositiveIntParam('sessionId')
    sessionId: number,
    @Body() body: UpdateSessionLocationRequestDto,
  ): Promise<SessionLocationResponseDto> {
    const view = await this.sessionsService.setLocation(sessionId, user.id, {
      locationId: body.location_id ?? null,
      locationLabel: body.location_label,
      latitude: body.latitude,
      longitude: body.longitude,
      openTime: body.open_time,
      closeTime: body.close_time,
    });
    return {
      session_id: view.sessionId,
      location_label: view.locationLabel,
      latitude: view.latitude,
      longitude: view.longitude,
      open_time: view.openTime,
      close_time: view.closeTime,
    };
  }
}
