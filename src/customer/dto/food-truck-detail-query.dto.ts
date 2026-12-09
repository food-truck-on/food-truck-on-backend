import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDefined, ValidateIf } from 'class-validator';
import { LatitudeQuery, LongitudeQuery } from './coordinate-query.js';

export const COORDINATE_PAIR_MESSAGE = 'lat 과 lng 는 함께 보내야 합니다.';

/** `lat`·`lng` 중 하나라도 보냈으면 둘 다 검사한다(하나만 보내면 빠진 쪽이 IsDefined 로 400). */
const eitherCoordinateSent = (dto: FoodTruckDetailQueryDto): boolean =>
  dto.lat !== undefined || dto.lng !== undefined;

/**
 * CUSTOMER-2 쿼리. `lat`·`lng` 는 둘 다 보내거나 둘 다 생략한다.
 * 형식·범위는 CUSTOMER-1 과 같다(`LatitudeQuery`·`LongitudeQuery`).
 */
export class FoodTruckDetailQueryDto {
  @ApiPropertyOptional({
    type: Number,
    example: 37.1234567,
    description:
      '현재 위도. -90~90 의 10진 소수(예: 37.5). 지수 표기·공백 불가. lng 와 함께 보낼 때만 distance_m 을 계산한다(하나만 보내면 400)',
    minimum: -90,
    maximum: 90,
  })
  @ValidateIf(eitherCoordinateSent)
  @IsDefined({ message: COORDINATE_PAIR_MESSAGE })
  @LatitudeQuery()
  lat?: number;

  @ApiPropertyOptional({
    type: Number,
    example: 127.1234567,
    description:
      '현재 경도. -180~180 의 10진 소수(예: 127.5). 지수 표기·공백 불가. lat 과 함께 보낼 때만 distance_m 을 계산한다(하나만 보내면 400)',
    minimum: -180,
    maximum: 180,
  })
  @ValidateIf(eitherCoordinateSent)
  @IsDefined({ message: COORDINATE_PAIR_MESSAGE })
  @LongitudeQuery()
  lng?: number;
}
