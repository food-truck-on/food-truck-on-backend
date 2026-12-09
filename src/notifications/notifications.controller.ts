import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiInternalServerErrorResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  type ApiParamOptions,
} from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { PositiveIntParam } from '../common/decorators/positive-int-param.decorator.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { TOO_MANY_REQUESTS_RESPONSE } from '../customer/customer-rate-limit.js';
import type { PushSubscriptionDto } from './dto/push-subscription.dto.js';
import { SubscribeNearbyRequestDto } from './dto/subscribe-nearby-request.dto.js';
import { SubscribeTruckRequestDto } from './dto/subscribe-truck-request.dto.js';
import { UnsubscribeRequestDto } from './dto/unsubscribe-request.dto.js';
import { VapidPublicKeyResponseDto } from './dto/vapid-public-key-response.dto.js';
import type { PushSubscriptionInput } from './notification.model.js';
import { TRUCK_SUBSCRIPTION_LIMIT } from './notifications.service.js';
import { NotificationsService } from './notifications.service.js';

const FOOD_TRUCK_ID_PARAM = {
  name: 'foodTruckId',
  schema: { type: 'integer', minimum: 1 },
  description: '푸드트럭 id (양의 정수, 아니면 400)',
} satisfies ApiParamOptions;

const SUBSCRIPTION_BAD_REQUEST_DESCRIPTION =
  'subscription 이 없거나 객체가 아님, endpoint 가 허용된 푸시 서비스 https 표준형 주소가 아님(포트·사용자 정보·1000자 초과·정규화하면 바뀌는 값 포함), p256dh·auth 가 base64url 이 아니거나 길이(65·16바이트)가 틀림, p256dh 가 P-256 곡선 위의 비압축 점이 아님';
const ENDPOINT_BAD_REQUEST_DESCRIPTION =
  'endpoint 가 허용된 푸시 서비스 https 주소가 아님(구독할 때와 같은 검사)';
const INTERNAL_DESCRIPTION = '서버 내부 오류 (DB 오류 등)';

function toSubscriptionInput(
  subscription: PushSubscriptionDto,
): PushSubscriptionInput {
  return {
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  };
}

/**
 * 웹 푸시 오픈 알림 구독 API. 손님용이라 인증이 없다(인증 가드 없음).
 * 손님 API 와 같은 ThrottlerGuard 를 건다. ThrottlerModule(CustomerModule 에서 설정)은 전역이라
 * 같은 설정·저장소·키(`customer:default:<IP>`)를 써서 손님 목록·상세와 한 바구니로 센다.
 * 응답·로그에 endpoint·키 원문을 남기지 않는다(204 는 본문이 없다).
 */
@ApiTags('Notification')
@UseGuards(ThrottlerGuard)
@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('customer/notifications/vapid-public-key')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '웹 푸시 VAPID 공개키 조회 (NOTIFICATION-4)',
    description:
      '인증 불필요. 브라우저가 pushManager.subscribe 의 applicationServerKey 로 쓸 서버 공개키(base64url)를 돌려준다.',
  })
  @ApiOkResponse({ type: VapidPublicKeyResponseDto, description: '조회 완료' })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  getVapidPublicKey(): VapidPublicKeyResponseDto {
    return { public_key: this.notificationsService.getVapidPublicKey() };
  }

  @Post('customer/food-trucks/:foodTruckId/subscribe')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '오픈 알림 구독 (NOTIFICATION-1)',
    description: `인증 불필요. 이 브라우저(subscription)에 이 트럭의 오픈 알림을 구독한다. 같은 구독을 다시 보내면 그대로 204(멱등), 같은 endpoint 의 키가 바뀌었으면 갱신한다. 브라우저 하나당 트럭 ${TRUCK_SUBSCRIPTION_LIMIT}개까지. 사장님이 오픈하면(STORE-SESSION-2) 웹 푸시로 알림을 보낸다.`,
  })
  @ApiParam(FOOD_TRUCK_ID_PARAM)
  @ApiNoContentResponse({ description: '구독 완료(이미 구독 중이어도)' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `foodTruckId 가 양의 정수가 아님, ${SUBSCRIPTION_BAD_REQUEST_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '그 id 의 푸드트럭이 없음',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `이 브라우저가 이미 트럭 ${TRUCK_SUBSCRIPTION_LIMIT}개를 구독함(새 트럭일 때만)`,
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async subscribeTruck(
    @PositiveIntParam('foodTruckId') foodTruckId: number,
    @Body() body: SubscribeTruckRequestDto,
  ): Promise<void> {
    await this.notificationsService.subscribeTruck(
      foodTruckId,
      toSubscriptionInput(body.subscription),
    );
  }

  @Delete('customer/food-trucks/:foodTruckId/subscribe')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '오픈 알림 구독 해지 (NOTIFICATION-3)',
    description:
      '인증 불필요. 이 브라우저(endpoint)의 이 트럭 구독만 지운다. 구독·트럭이 없어도 204(존재 여부를 알려 주지 않는다).',
  })
  @ApiParam(FOOD_TRUCK_ID_PARAM)
  @ApiNoContentResponse({ description: '해지 완료(구독이 없었어도)' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `foodTruckId 가 양의 정수가 아님, ${ENDPOINT_BAD_REQUEST_DESCRIPTION}`,
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async unsubscribeTruck(
    @PositiveIntParam('foodTruckId') foodTruckId: number,
    @Body() body: UnsubscribeRequestDto,
  ): Promise<void> {
    await this.notificationsService.unsubscribeTruck(
      foodTruckId,
      body.endpoint,
    );
  }

  @Post('customer/notifications/nearby')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '주변 트럭 오픈 알림 구독 (NOTIFICATION-2)',
    description:
      '인증 불필요. (lat, lng) 에서 radius(m) 안에서 트럭이 오픈하면 알림을 받도록 구독한다. 브라우저당 영역 하나라 다시 보내면 교체한다. 반경 안에서 트럭이 오픈하면(STORE-SESSION-2) 웹 푸시로 알림을 보낸다.',
  })
  @ApiNoContentResponse({ description: '구독(또는 교체) 완료' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${SUBSCRIPTION_BAD_REQUEST_DESCRIPTION}, lat·lng 가 없거나 숫자(JSON number)가 아니거나 범위를 벗어남, radius 가 100~5000 정수가 아님`,
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async subscribeNearby(
    @Body() body: SubscribeNearbyRequestDto,
  ): Promise<void> {
    await this.notificationsService.subscribeNearby(
      toSubscriptionInput(body.subscription),
      { latitude: body.lat, longitude: body.lng, radiusM: body.radius },
    );
  }

  @Delete('customer/notifications/nearby')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '주변 트럭 오픈 알림 구독 해지 (NOTIFICATION-5)',
    description:
      '인증 불필요. 이 브라우저(endpoint)의 주변 구독을 지운다. 없어도 204. 트럭 구독(NOTIFICATION-1)은 그대로 둔다.',
  })
  @ApiNoContentResponse({ description: '해지 완료(구독이 없었어도)' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: ENDPOINT_BAD_REQUEST_DESCRIPTION,
  })
  @ApiTooManyRequestsResponse(TOO_MANY_REQUESTS_RESPONSE)
  @ApiInternalServerErrorResponse({
    type: ErrorResponseDto,
    description: INTERNAL_DESCRIPTION,
  })
  async unsubscribeNearby(@Body() body: UnsubscribeRequestDto): Promise<void> {
    await this.notificationsService.unsubscribeNearby(body.endpoint);
  }
}
