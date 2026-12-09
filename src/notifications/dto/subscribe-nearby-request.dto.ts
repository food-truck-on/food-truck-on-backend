import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import {
  LATITUDE_MAX,
  LATITUDE_MIN,
  LONGITUDE_MAX,
  LONGITUDE_MIN,
  LatitudeBody,
  LongitudeBody,
} from '../../customer/dto/coordinate-query.js';
import {
  NEARBY_RADIUS_DEFAULT_M,
  NEARBY_RADIUS_MAX_M,
  NEARBY_RADIUS_MIN_M,
} from '../../customer/dto/nearby-food-trucks-query.dto.js';
import {
  PushSubscriptionDto,
  SubscriptionField,
} from './push-subscription.dto.js';

/**
 * NOTIFICATION-2 본문. lat·lng·radius 는 CUSTOMER-1 과 같은 범위·메시지를 쓰되,
 * JSON 본문이라 숫자(JSON number)로 받는다(문자열 `"37.5"` 는 400).
 */
export class SubscribeNearbyRequestDto {
  @SubscriptionField()
  subscription: PushSubscriptionDto;

  @ApiProperty({
    type: Number,
    example: 37.1234567,
    minimum: LATITUDE_MIN,
    maximum: LATITUDE_MAX,
    description: '알림을 받을 영역의 중심 위도(JSON 숫자)',
  })
  @LatitudeBody()
  lat: number;

  @ApiProperty({
    type: Number,
    example: 127.1234567,
    minimum: LONGITUDE_MIN,
    maximum: LONGITUDE_MAX,
    description: '알림을 받을 영역의 중심 경도(JSON 숫자)',
  })
  @LongitudeBody()
  lng: number;

  @ApiPropertyOptional({
    type: 'integer',
    example: NEARBY_RADIUS_DEFAULT_M,
    default: NEARBY_RADIUS_DEFAULT_M,
    minimum: NEARBY_RADIUS_MIN_M,
    maximum: NEARBY_RADIUS_MAX_M,
    description: `반경(m). ${NEARBY_RADIUS_MIN_M}~${NEARBY_RADIUS_MAX_M} 정수(JSON 숫자), 생략하면 ${NEARBY_RADIUS_DEFAULT_M}`,
  })
  @IsInt({ message: 'radius 는 정수여야 합니다.' })
  @Min(NEARBY_RADIUS_MIN_M, {
    message: `radius 는 ${NEARBY_RADIUS_MIN_M} 이상이어야 합니다.`,
  })
  @Max(NEARBY_RADIUS_MAX_M, {
    message: `radius 는 ${NEARBY_RADIUS_MAX_M} 이하여야 합니다.`,
  })
  radius: number = NEARBY_RADIUS_DEFAULT_M;
}
