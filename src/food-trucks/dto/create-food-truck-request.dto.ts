import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** 앞뒤 공백을 제거한 뒤의 최대 길이 */
export const FOOD_TRUCK_NAME_MAX_LENGTH = 30;

export class CreateFoodTruckRequestDto {
  @ApiProperty({
    example: '타코야끼 달인',
    description: '푸드트럭 이름. 앞뒤 공백을 제거한 뒤 1~30자',
    minLength: 1,
    maxLength: FOOD_TRUCK_NAME_MAX_LENGTH,
  })
  // 문자열일 때만 다듬는다. 문자열이 아니면 그대로 두어 IsString 이 400 으로 거절한다.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'name 은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'name 은 비어 있을 수 없습니다.' })
  @MaxLength(FOOD_TRUCK_NAME_MAX_LENGTH, {
    message: `name 은 ${FOOD_TRUCK_NAME_MAX_LENGTH}자 이하여야 합니다.`,
  })
  name: string;
}
