import { ApiProperty } from '@nestjs/swagger';

/** MENU-6 품절 토글 응답 */
export class MenuSoldOutResponseDto {
  @ApiProperty({ example: 1, description: '메뉴 id' })
  id: number;

  @ApiProperty({ example: '타코야끼 8알', description: '메뉴 이름' })
  name: string;

  @ApiProperty({
    example: true,
    description: '토글 후 오늘(KST) 품절인지',
  })
  is_sold_out: boolean;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-12-09',
    description:
      '품절로 바꾼 날(KST, YYYY-MM-DD). 품절이면 오늘, 품절 해제면 null',
  })
  sold_out_date: string | null;
}
