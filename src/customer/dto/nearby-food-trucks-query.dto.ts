import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNumber, Max, Min } from 'class-validator';
import { FINITE_NUMBER } from '../../locations/dto/create-location-request.dto.js';

export const NEARBY_RADIUS_DEFAULT_M = 1000;
export const NEARBY_RADIUS_MIN_M = 100;
export const NEARBY_RADIUS_MAX_M = 5000;

/** 부호 있는 10진 소수(`37`, `-37.5`). 지수(`1e3`)·`+`·앞뒤 공백·`NaN`·`Infinity` 는 아니다. */
const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;
/** 부호 있는 10진 정수 */
const INTEGER_PATTERN = /^-?\d+$/;

/**
 * 쿼리 문자열을 숫자로 바꾼다(전역 ValidationPipe 의 암묵 변환은 꺼져 있다).
 * 형식이 맞는 문자열만 바꾸고, 아니면(빈 문자열·공백·`abc`·배열 등) 그대로 두어
 * 뒤의 IsNumber·IsInt 가 400 으로 거절한다. 자릿수가 너무 많아 Infinity 가 되면 FINITE_NUMBER 가 거절한다.
 */
function toQueryNumber(pattern: RegExp) {
  return ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' && pattern.test(value) ? Number(value) : value;
}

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
  @Transform(toQueryNumber(DECIMAL_PATTERN))
  @IsNumber(FINITE_NUMBER, { message: 'lat 은 숫자여야 합니다.' })
  @Min(-90, { message: 'lat 은 -90 이상이어야 합니다.' })
  @Max(90, { message: 'lat 은 90 이하여야 합니다.' })
  lat: number;

  @ApiProperty({
    type: Number,
    example: 127.1234567,
    description:
      '현재 경도. -180~180 의 10진 소수(예: 127.5). 지수 표기·공백 불가',
    minimum: -180,
    maximum: 180,
  })
  @Transform(toQueryNumber(DECIMAL_PATTERN))
  @IsNumber(FINITE_NUMBER, { message: 'lng 는 숫자여야 합니다.' })
  @Min(-180, { message: 'lng 는 -180 이상이어야 합니다.' })
  @Max(180, { message: 'lng 는 180 이하여야 합니다.' })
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
