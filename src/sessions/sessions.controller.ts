import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
import { TodaySessionResponseDto } from './dto/today-session-response.dto.js';
import { SessionsService } from './sessions.service.js';

const FOOD_TRUCK_ID_PARAM = {
  name: 'foodTruckId',
  schema: { type: 'integer', minimum: 1 },
  description: '푸드트럭 id (양의 정수)',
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
}
