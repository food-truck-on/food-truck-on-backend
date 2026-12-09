import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 앞뒤 공백을 제거한 뒤의 최대 길이 */
export const MENU_NAME_MAX_LENGTH = 30;
/** 가격 상한(원) */
export const MENU_PRICE_MAX = 10_000_000;

/** 문자열일 때만 다듬는다. 문자열이 아니면 그대로 두어 IsString 이 400 으로 거절한다. */
const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateMenuRequestDto {
  @ApiProperty({
    example: '타코야끼 8알',
    description: '메뉴 이름. 앞뒤 공백을 제거한 뒤 1~30자. 중복 허용',
    minLength: 1,
    maxLength: MENU_NAME_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString({ message: 'name 은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'name 은 비어 있을 수 없습니다.' })
  @MaxLength(MENU_NAME_MAX_LENGTH, {
    message: `name 은 ${MENU_NAME_MAX_LENGTH}자 이하여야 합니다.`,
  })
  name: string;

  @ApiProperty({
    example: 5000,
    description: '가격(원). 0~10,000,000 정수(문자열·소수 불가)',
    type: 'integer',
    minimum: 0,
    maximum: MENU_PRICE_MAX,
  })
  @IsInt({ message: 'price 는 정수여야 합니다.' })
  @Min(0, { message: 'price 는 0 이상이어야 합니다.' })
  @Max(MENU_PRICE_MAX, {
    message: `price 는 ${MENU_PRICE_MAX} 이하여야 합니다.`,
  })
  price: number;
}
