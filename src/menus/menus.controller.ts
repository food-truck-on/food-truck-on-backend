import {
  Body,
  Controller,
  Delete,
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
import { CreateMenuRequestDto } from './dto/create-menu-request.dto.js';
import { MenuResponseDto } from './dto/menu-response.dto.js';
import { MenuSoldOutResponseDto } from './dto/menu-sold-out-response.dto.js';
import { UpdateMenuRequestDto } from './dto/update-menu-request.dto.js';
import {
  MenusService,
  type MenuSoldOutView,
  type MenuView,
} from './menus.service.js';

const UNAUTHORIZED_DESCRIPTION = 'access_token 이 없거나 만료·무효';
const FORBIDDEN_DESCRIPTION = '다른 사장님의 푸드트럭';
const INTERNAL_DESCRIPTION = '서버 내부 오류 (DB 오류 등)';
const FOOD_TRUCK_ID_PARAM = {
  name: 'foodTruckId',
  schema: { type: 'integer', minimum: 1 },
  description: '푸드트럭 id (양의 정수)',
} satisfies ApiParamOptions;
const MENU_ID_PARAM = {
  name: 'menuId',
  schema: { type: 'integer', minimum: 1 },
  description: '메뉴 id (양의 정수)',
} satisfies ApiParamOptions;

function toResponse(menu: MenuView): MenuResponseDto {
  return {
    id: menu.id,
    name: menu.name,
    price: menu.price,
    is_sold_out: menu.isSoldOut,
    is_active: menu.isActive,
  };
}

function toSoldOutResponse(menu: MenuSoldOutView): MenuSoldOutResponseDto {
  return {
    id: menu.id,
    name: menu.name,
    is_sold_out: menu.isSoldOut,
    sold_out_date: menu.soldOutDate,
  };
}

@ApiTags('Menus')
@ApiBearerAuth()
@ApiParam(FOOD_TRUCK_ID_PARAM)
@UseGuards(JwtAuthGuard)
@Controller('food-trucks/:foodTruckId/menus')
export class MenusController {
  constructor(private readonly menusService: MenusService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '메뉴 목록 조회 (MENU-1)',
    description:
      '내 푸드트럭의 메뉴를 비활성 메뉴까지 등록 순으로 돌려준다. 없으면 빈 배열. is_sold_out 은 오늘(KST) 품절로 바꾼 메뉴만 true.',
  })
  @ApiOkResponse({ type: MenuResponseDto, isArray: true })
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
  ): Promise<MenuResponseDto[]> {
    const menus = await this.menusService.list(foodTruckId, user.id);
    return menus.map(toResponse);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: '메뉴 추가 (MENU-2)',
    description:
      'name(1~30자)은 앞뒤 공백을 제거해 저장한다. price 는 0~10,000,000 정수. 새 메뉴는 품절 아님·판매 중이다.',
  })
  @ApiCreatedResponse({ type: MenuResponseDto, description: '추가 완료' })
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
    @Body() body: CreateMenuRequestDto,
  ): Promise<MenuResponseDto> {
    const menu = await this.menusService.add(foodTruckId, user.id, {
      name: body.name,
      price: body.price,
    });
    return toResponse(menu);
  }

  @Put(':menuId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '메뉴 수정 (MENU-3)',
    description:
      'name·price·is_sold_out 은 필수다. is_sold_out 이 true 면 오늘(KST) 품절, false 면 품절 해제. is_active 는 선택이며 보내지 않으면 기존 값을 유지한다.',
  })
  @ApiParam(MENU_ID_PARAM)
  @ApiOkResponse({ type: MenuResponseDto, description: '수정 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'foodTruckId·menuId 가 양의 정수가 아니거나, 본문 값이 없거나 형식·길이·범위를 벗어남',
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
    description: '푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async update(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @PositiveIntParam('menuId')
    menuId: number,
    @Body() body: UpdateMenuRequestDto,
  ): Promise<MenuResponseDto> {
    const menu = await this.menusService.update(foodTruckId, user.id, menuId, {
      name: body.name,
      price: body.price,
      isSoldOut: body.is_sold_out,
      isActive: body.is_active,
    });
    return toResponse(menu);
  }

  @Put(':menuId/sold-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '메뉴 품절 토글 (MENU-6)',
    description:
      '본문 없음. 오늘(KST) 품절이면 해제하고, 아니면(품절 아님·어제 이전 품절) 오늘 품절로 바꾼다. 그 사이 다른 요청이 품절 상태를 먼저 바꿨으면 409.',
  })
  @ApiParam(MENU_ID_PARAM)
  @ApiOkResponse({ type: MenuSoldOutResponseDto, description: '토글 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'foodTruckId·menuId 가 양의 정수가 아님',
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
    description: '푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      '메뉴를 읽은 뒤 다른 요청이 품절 상태를 먼저 바꿨거나 메뉴가 지워짐 (다시 시도)',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async toggleSoldOut(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @PositiveIntParam('menuId')
    menuId: number,
  ): Promise<MenuSoldOutResponseDto> {
    const menu = await this.menusService.toggleSoldOut(
      foodTruckId,
      user.id,
      menuId,
    );
    return toSoldOutResponse(menu);
  }

  @Delete(':menuId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '메뉴 삭제 (MENU-4)',
    description:
      '메뉴를 지운다. 지난 영업 세션의 메뉴 스냅샷은 menu_id 만 비워지고 이름·가격은 남는다.',
  })
  @ApiParam(MENU_ID_PARAM)
  @ApiNoContentResponse({ description: '삭제 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'foodTruckId·menuId 가 양의 정수가 아님',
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
    description: '푸드트럭이 없거나, 그 트럭의 메뉴가 아니거나 없음',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async remove(
    @CurrentUser() user: User,
    @PositiveIntParam('foodTruckId')
    foodTruckId: number,
    @PositiveIntParam('menuId')
    menuId: number,
  ): Promise<void> {
    await this.menusService.remove(foodTruckId, user.id, menuId);
  }
}
