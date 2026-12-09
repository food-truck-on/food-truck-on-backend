import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';

/** 앞뒤 공백을 제거한 뒤의 최대 길이 */
export const FOOD_TRUCK_NAME_MAX_LENGTH = 30;
/** 소개글: 앞뒤 공백을 제거한 뒤의 최대 길이 (DB check `char_length(description) <= 200` 과 같다) */
export const FOOD_TRUCK_DESCRIPTION_MAX_LENGTH = 200;

/** 문자열일 때만 다듬는다. 문자열이 아니면 그대로 두어 IsString 이 400 으로 거절한다. */
const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** 소개글: 문자열이면 다듬고, 다듬은 결과가 빈 문자열이면 null(소개글 없음)로 바꾼다. */
const trimDescription = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * 푸드트럭 이름·소개글 규칙. 등록(FOOD-TRUCK-2)과 수정(FOOD-TRUCK-3)이 같이 쓴다.
 * - name: 필수, 앞뒤 공백 제거 후 1~30자
 * - description: 선택, 문자열이면 앞뒤 공백 제거 후 0~200자. 빈 문자열·null·생략은 소개글 없음(null)
 */
export class CreateFoodTruckRequestDto {
  @ApiProperty({
    example: '타코야끼 달인',
    description: '푸드트럭 이름. 앞뒤 공백을 제거한 뒤 1~30자',
    minLength: 1,
    maxLength: FOOD_TRUCK_NAME_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString({ message: 'name 은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'name 은 비어 있을 수 없습니다.' })
  @MaxLength(FOOD_TRUCK_NAME_MAX_LENGTH, {
    message: `name 은 ${FOOD_TRUCK_NAME_MAX_LENGTH}자 이하여야 합니다.`,
  })
  name: string;

  /** 생략(undefined)·null·빈 문자열은 검사를 건너뛴다(소개글 없음). 그 밖의 값은 문자열·길이를 검사한다. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '겉바속촉 타코야끼를 굽습니다.',
    description:
      '소개글(선택). 앞뒤 공백을 제거한 뒤 0~200자. 빈 문자열·null·생략이면 소개글 없음(null)으로 저장',
    maxLength: FOOD_TRUCK_DESCRIPTION_MAX_LENGTH,
  })
  @Transform(trimDescription)
  @ValidateIf(
    (_object: unknown, value: unknown) => value !== undefined && value !== null,
  )
  @IsString({ message: 'description 은 문자열이어야 합니다.' })
  @MaxLength(FOOD_TRUCK_DESCRIPTION_MAX_LENGTH, {
    message: `description 은 ${FOOD_TRUCK_DESCRIPTION_MAX_LENGTH}자 이하여야 합니다.`,
  })
  description?: string | null;
}
