import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  FINITE_NUMBER,
  trimString,
} from '../../locations/dto/create-location-request.dto.js';

/** 앞뒤 공백을 제거한 뒤의 최대 길이 */
export const SESSION_LOCATION_LABEL_MAX_LENGTH = 100;

/** 영업 시간 `HH:mm` (00:00~23:59). `24:00`·`9:00`·`12:60` 은 받지 않는다. */
export const SESSION_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * LOCATION-4 본문. 좌표 규칙은 장소 추가(LOCATION-2)와 같다.
 * `IsOptional` 은 undefined·null 모두 검사를 건너뛴다. 선택 필드는 null 을 "비움"으로 받는다.
 */
export class UpdateSessionLocationRequestDto {
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    example: 1,
    minimum: 1,
    description:
      '자주 가는 장소 id(양의 정수). 그 트럭의 장소여야 한다. 생략하거나 null 이면 지정 장소 없이 직접 입력한 위치로 저장',
  })
  @IsOptional()
  @IsInt({ message: 'location_id 는 정수여야 합니다.' })
  @Min(1, { message: 'location_id 는 1 이상이어야 합니다.' })
  location_id?: number | null;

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

  @ApiProperty({
    example: '행복아파트 정문 앞',
    description: '영업 위치 이름. 앞뒤 공백을 제거한 뒤 1~100자',
    minLength: 1,
    maxLength: SESSION_LOCATION_LABEL_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString({ message: 'location_label 은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'location_label 은 비어 있을 수 없습니다.' })
  @MaxLength(SESSION_LOCATION_LABEL_MAX_LENGTH, {
    message: `location_label 은 ${SESSION_LOCATION_LABEL_MAX_LENGTH}자 이하여야 합니다.`,
  })
  location_label: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '11:00',
    pattern: SESSION_TIME_PATTERN.source,
    description:
      '영업 시작 시간(HH:mm, 00:00~23:59). 생략하면 기존 값 유지, null 이면 비움',
  })
  @IsOptional()
  @IsString({ message: 'open_time 은 문자열이어야 합니다.' })
  @Matches(SESSION_TIME_PATTERN, {
    message: 'open_time 은 HH:mm(00:00~23:59) 형식이어야 합니다.',
  })
  open_time?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '20:00',
    pattern: SESSION_TIME_PATTERN.source,
    description:
      '영업 종료 시간(HH:mm, 00:00~23:59). 생략하면 기존 값 유지, null 이면 비움. 시작보다 이른 값(자정 넘는 영업)도 허용',
  })
  @IsOptional()
  @IsString({ message: 'close_time 은 문자열이어야 합니다.' })
  @Matches(SESSION_TIME_PATTERN, {
    message: 'close_time 은 HH:mm(00:00~23:59) 형식이어야 합니다.',
  })
  close_time?: string | null;
}
