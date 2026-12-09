import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import {
  LatitudeQuery,
  LongitudeQuery,
  toQueryNumber,
} from './coordinate-query.js';

export const NEARBY_RADIUS_DEFAULT_M = 1000;
export const NEARBY_RADIUS_MIN_M = 100;
export const NEARBY_RADIUS_MAX_M = 5000;

/** 부호 있는 10진 정수 */
const INTEGER_PATTERN = /^-?\d+$/;

/** CUSTOMER-1 쿼리 */
export class NearbyFoodTrucksQueryDto {
  @ApiProperty({
    type: Number,
    example: 37.1234567,
    description:
      '현재 위도. -90~90 의 10진 소수(예: 37.5). 지수 표기·공백 불가',
    minimum: -90,
    maximum: 90,
  })
  @LatitudeQuery()
  lat: number;

  @ApiProperty({
    type: Number,
    example: 127.1234567,
    description:
      '현재 경도. -180~180 의 10진 소수(예: 127.5). 지수 표기·공백 불가',
    minimum: -180,
    maximum: 180,
  })
  @LongitudeQuery()
  lng: number;

  @ApiPropertyOptional({
    type: 'integer',
    example: NEARBY_RADIUS_DEFAULT_M,
    default: NEARBY_RADIUS_DEFAULT_M,
    description: `반경(m). ${NEARBY_RADIUS_MIN_M}~${NEARBY_RADIUS_MAX_M} 정수, 생략하면 ${NEARBY_RADIUS_DEFAULT_M}`,
    minimum: NEARBY_RADIUS_MIN_M,
    maximum: NEARBY_RADIUS_MAX_M,
  })
  @Transform(toQueryNumber(INTEGER_PATTERN))
  @IsInt({ message: 'radius 는 정수여야 합니다.' })
  @Min(NEARBY_RADIUS_MIN_M, {
    message: `radius 는 ${NEARBY_RADIUS_MIN_M} 이상이어야 합니다.`,
  })
  @Max(NEARBY_RADIUS_MAX_M, {
    message: `radius 는 ${NEARBY_RADIUS_MAX_M} 이하여야 합니다.`,
  })
  radius: number = NEARBY_RADIUS_DEFAULT_M;
}
