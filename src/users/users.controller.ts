import {
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiInternalServerErrorResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import type { User } from './user.model.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '회원탈퇴 (AUTH-4)',
    description:
      '현재 사용자를 하드 삭제한다(복구 불가). refresh token 은 즉시 무효가 되고, 이미 발급된 access token 으로 하는 이후 호출은 401 이 된다. 연관 데이터는 함께 삭제된다.',
  })
  @ApiNoContentResponse({ description: '탈퇴 완료 (본문 없음)' })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'access_token 이 없거나 만료·무효 (이미 탈퇴한 사용자 포함)',
  })
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: '서버 내부 오류 (DB 오류 등)',
  })
  async withdraw(@CurrentUser() user: User): Promise<void> {
    await this.usersService.withdraw(user.id);
  }
}
