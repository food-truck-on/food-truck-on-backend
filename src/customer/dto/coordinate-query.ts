import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';
import { FINITE_NUMBER } from '../../locations/dto/create-location-request.dto.js';

/** 부호 있는 10진 소수(`37`, `-37.5`). 지수(`1e3`)·`+`·앞뒤 공백·`NaN`·`Infinity` 는 아니다. */
const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

/**
 * 쿼리 문자열을 숫자로 바꾼다(전역 ValidationPipe 의 암묵 변환은 꺼져 있다).
 * 형식이 맞는 문자열만 바꾸고, 아니면(빈 문자열·공백·`abc`·배열 등) 그대로 두어
 * 뒤의 IsNumber·IsInt 가 400 으로 거절한다. 자릿수가 너무 많아 Infinity 가 되면 FINITE_NUMBER 가 거절한다.
 */
export function toQueryNumber(pattern: RegExp) {
  return ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' && pattern.test(value) ? Number(value) : value;
}

export const LATITUDE_MIN = -90;
export const LATITUDE_MAX = 90;
export const LONGITUDE_MIN = -180;
export const LONGITUDE_MAX = 180;

/** `lat` 숫자·범위 검사(쿼리·본문 공통) */
function latitudeChecks(): PropertyDecorator {
  return applyDecorators(
    IsNumber(FINITE_NUMBER, { message: 'lat 은 숫자여야 합니다.' }),
    Min(LATITUDE_MIN, { message: `lat 은 ${LATITUDE_MIN} 이상이어야 합니다.` }),
    Max(LATITUDE_MAX, { message: `lat 은 ${LATITUDE_MAX} 이하여야 합니다.` }),
  );
}

/** `lng` 숫자·범위 검사(쿼리·본문 공통) */
function longitudeChecks(): PropertyDecorator {
  return applyDecorators(
    IsNumber(FINITE_NUMBER, { message: 'lng 는 숫자여야 합니다.' }),
    Min(LONGITUDE_MIN, {
      message: `lng 는 ${LONGITUDE_MIN} 이상이어야 합니다.`,
    }),
    Max(LONGITUDE_MAX, {
      message: `lng 는 ${LONGITUDE_MAX} 이하여야 합니다.`,
    }),
  );
}

/**
 * 손님 화면 쿼리 `lat`(위도) 검사: 10진 소수 문자열 → 숫자, 유한한 수, -90~90.
 * CUSTOMER-1·2 가 같은 규칙을 쓴다. 필수 여부(IsOptional·ValidateIf)와 Swagger 표시는 DTO 가 정한다.
 */
export function LatitudeQuery(): PropertyDecorator {
  return applyDecorators(
    Transform(toQueryNumber(DECIMAL_PATTERN)),
    latitudeChecks(),
  );
}

/** 손님 화면 쿼리 `lng`(경도) 검사: 10진 소수 문자열 → 숫자, 유한한 수, -180~180. */
export function LongitudeQuery(): PropertyDecorator {
  return applyDecorators(
    Transform(toQueryNumber(DECIMAL_PATTERN)),
    longitudeChecks(),
  );
}

/**
 * JSON 본문 `lat`(위도) 검사: JSON 숫자만(문자열 `"37.5"` 는 400), 유한한 수, -90~90.
 * 쿼리용과 범위·메시지가 같다(NOTIFICATION-2). 본문은 이미 JSON 숫자라 문자열 변환을 하지 않는다.
 */
export function LatitudeBody(): PropertyDecorator {
  return latitudeChecks();
}

/** JSON 본문 `lng`(경도) 검사: JSON 숫자만, 유한한 수, -180~180. 쿼리용과 범위·메시지가 같다. */
export function LongitudeBody(): PropertyDecorator {
  return longitudeChecks();
}
