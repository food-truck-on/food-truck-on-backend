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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiInternalServerErrorResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import type { User } from '../users/user.model.js';
import { CreateFoodTruckRequestDto } from './dto/create-food-truck-request.dto.js';
import { FoodTruckResponseDto } from './dto/food-truck-response.dto.js';
import { FoodTrucksService } from './food-trucks.service.js';

@ApiTags('FoodTrucks')
@Controller('food-trucks')
export class FoodTrucksController {
  constructor(private readonly foodTrucksService: FoodTrucksService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '푸드트럭 등록 (FOOD-TRUCK-2)',
    description:
      '현재 사장님의 푸드트럭을 등록한다. 사장님 1명당 1대만 등록할 수 있다. name 은 앞뒤 공백을 제거한 뒤 1~30자. share_url 은 프론트 origin + /t/{share_slug}.',
  })
  @ApiCreatedResponse({ type: FoodTruckResponseDto, description: '등록 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'name 이 없거나 문자열이 아니거나, 앞뒤 공백 제거 후 비어 있거나 30자 초과',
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
    );
    return {
      id: registered.id,
      name: registered.name,
      share_url: registered.shareUrl,
    };
  }
}
