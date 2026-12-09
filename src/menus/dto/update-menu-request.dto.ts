import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, ValidateIf } from 'class-validator';
import { CreateMenuRequestDto } from './create-menu-request.dto.js';

/** MENU-3 본문. `name`·`price` 규칙은 추가(MENU-2)와 같다. */
export class UpdateMenuRequestDto extends CreateMenuRequestDto {
  @ApiProperty({
    example: true,
    description: '오늘(KST) 품절 여부. true 면 오늘 품절, false 면 품절 해제',
  })
  @IsBoolean({ message: 'is_sold_out 은 boolean 이어야 합니다.' })
  is_sold_out: boolean;

  /**
   * 선택. 보내지 않으면 기존 값을 그대로 둔다.
   * `IsOptional` 은 null 도 건너뛰므로, undefined 일 때만 검사를 건너뛰어 null 은 400 이 되게 한다.
   */
  @ApiPropertyOptional({
    example: true,
    description: '판매 중 여부. 보내지 않으면 기존 값 유지(null 불가)',
  })
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'is_active 는 boolean 이어야 합니다.' })
  is_active?: boolean;
}
