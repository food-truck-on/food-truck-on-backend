import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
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
import { ImportYesterdayMenusResponseDto } from './dto/import-yesterday-menus-response.dto.js';
import { SessionMenuImportService } from './session-menu-import.service.js';

const SESSION_ID_PARAM = {
  name: 'sessionId',
  schema: { type: 'integer', minimum: 1 },
  description: '영업 세션 id (양의 정수)',
} satisfies ApiParamOptions;

/** 세션 경로의 메뉴 API (MENU-5). 전체 경로를 메서드에 쓴다. */
@ApiTags('Menus')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class SessionMenusController {
  constructor(private readonly importService: SessionMenuImportService) {}

  @Post('sessions/:sessionId/menus/import-yesterday')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '어제 메뉴 가져오기 (MENU-5)',
    description:
      'preparing 세션에서 어제(session_date 하루 전) 세션의 메뉴 스냅샷을 트럭 메뉴로 되살린다. 원본 메뉴가 있으면 판매 중(is_active)으로 되돌리고(이름·가격은 현재 값 유지), 지워졌으면 스냅샷 이름·가격으로 새로 만든다. 다시 불러도 중복 생성하지 않는다. 본문은 없다(보내도 무시).',
  })
  @ApiParam(SESSION_ID_PARAM)
  @ApiOkResponse({
    type: ImportYesterdayMenusResponseDto,
    description: '가져오기 완료 (어제 세션이 없거나 스냅샷이 비면 0건)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'sessionId 가 양의 정수가 아님',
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
    description: '세션이 없음',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: '준비 중(preparing)이 아닌 세션 (이미 오픈·종료함)',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description:
      '서버 내부 오류 (DB 오류 등. 끝난 쓰기는 남으며 다시 부르면 이어서 처리됨)',
  })
  async importYesterday(
    @CurrentUser() user: User,
    @PositiveIntParam('sessionId')
    sessionId: number,
  ): Promise<ImportYesterdayMenusResponseDto> {
    const view = await this.importService.importYesterday(sessionId, user.id);
    return {
      imported_count: view.importedCount,
      menus: view.menus.map((menu) => ({
        id: menu.id,
        name: menu.name,
        price: menu.price,
        is_sold_out: menu.isSoldOut,
      })),
    };
  }
}
