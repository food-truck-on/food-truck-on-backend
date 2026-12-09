import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 앞뒤 공백을 제거한 뒤의 최대 길이 */
export const LOCATION_NAME_MAX_LENGTH = 30;
export const LOCATION_ADDRESS_MAX_LENGTH = 100;

/** 문자열일 때만 다듬는다. 문자열이 아니면 그대로 두어 IsString 이 400 으로 거절한다. */
export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** NaN·Infinity 는 받지 않는다. 문자열("37.1")은 숫자로 바꾸지 않고 400 이다. */
export const FINITE_NUMBER = { allowNaN: false, allowInfinity: false };

export class CreateLocationRequestDto {
  @ApiProperty({
    example: '행복아파트 정문',
    description: '장소 이름. 앞뒤 공백을 제거한 뒤 1~30자. 중복 허용',
    minLength: 1,
    maxLength: LOCATION_NAME_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString({ message: 'name 은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'name 은 비어 있을 수 없습니다.' })
  @MaxLength(LOCATION_NAME_MAX_LENGTH, {
    message: `name 은 ${LOCATION_NAME_MAX_LENGTH}자 이하여야 합니다.`,
  })
  name: string;

  @ApiProperty({
    example: '행복아파트 정문 앞',
    description: '주소. 앞뒤 공백을 제거한 뒤 1~100자',
    minLength: 1,
    maxLength: LOCATION_ADDRESS_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString({ message: 'address 는 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'address 는 비어 있을 수 없습니다.' })
  @MaxLength(LOCATION_ADDRESS_MAX_LENGTH, {
    message: `address 는 ${LOCATION_ADDRESS_MAX_LENGTH}자 이하여야 합니다.`,
  })
  address: string;

  @ApiProperty({
    example: 37.1234567,
    description: '위도. -90~90 숫자(문자열 불가). 소수 7자리로 저장된다',
    minimum: -90,
    maximum: 90,
  })
  @IsNumber(FINITE_NUMBER, { message: 'latitude 는 숫자여야 합니다.' })
  @Min(-90, { message: 'latitude 는 -90 이상이어야 합니다.' })
  @Max(90, { message: 'latitude 는 90 이하여야 합니다.' })
  latitude: number;

  @ApiProperty({
    example: 127.1234567,
    description: '경도. -180~180 숫자(문자열 불가). 소수 7자리로 저장된다',
    minimum: -180,
    maximum: 180,
  })
  @IsNumber(FINITE_NUMBER, { message: 'longitude 는 숫자여야 합니다.' })
  @Min(-180, { message: 'longitude 는 -180 이상이어야 합니다.' })
  @Max(180, { message: 'longitude 는 180 이하여야 합니다.' })
  longitude: number;
}
