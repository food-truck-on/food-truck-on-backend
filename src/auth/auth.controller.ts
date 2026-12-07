import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import type { User } from '../users/user.model.js';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { RefreshTokenRequestDto } from './dto/refresh-token-request.dto.js';
import { TokenPairResponseDto } from './dto/token-pair-response.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '리프레시 토큰 재발급 (AUTH-2)',
    description:
      '기존 refresh token 을 무효화하고 새 access token·refresh token 을 발급한다(rotation).',
  })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'refresh_token 이 없거나 문자열이 아님',
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description:
      'refresh_token 이 유효하지 않거나 만료됨, 또는 다른 기기 재발급으로 무효화됨',
  })
  async refresh(
    @Body() body: RefreshTokenRequestDto,
  ): Promise<TokenPairResponseDto> {
    const pair = await this.authService.refresh(body.refresh_token);
    return {
      access_token: pair.accessToken,
      refresh_token: pair.refreshToken,
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '로그아웃 (AUTH-3)',
    description: '사용자의 refresh token 을 무효화한다.',
  })
  @ApiNoContentResponse({ description: '로그아웃 완료 (본문 없음)' })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description:
      'access_token 이 없거나 만료·무효 (프론트는 로그아웃 완료로 처리)',
  })
  async logout(@CurrentUser() user: User): Promise<void> {
    await this.authService.logout(user.id);
  }
}
