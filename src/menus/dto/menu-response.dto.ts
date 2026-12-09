import { ApiProperty } from '@nestjs/swagger';

export class MenuResponseDto {
  @ApiProperty({ example: 1, description: '메뉴 id' })
  id: number;

  @ApiProperty({
    example: '타코야끼 8알',
    description: '앞뒤 공백을 제거해 저장한 이름',
  })
  name: string;

  @ApiProperty({ example: 5000, description: '가격(원)', type: 'integer' })
  price: number;

  @ApiProperty({
    example: false,
    description: '오늘(KST) 품절인지. 품절로 바꾼 날이 오늘일 때만 true',
  })
  is_sold_out: boolean;

  @ApiProperty({ example: true, description: '판매 중인지' })
  is_active: boolean;
}
