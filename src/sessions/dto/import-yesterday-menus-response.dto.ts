import { ApiProperty } from '@nestjs/swagger';

export class ImportedMenuDto {
  @ApiProperty({ example: 1, description: '메뉴 id (MENU-1 의 id)' })
  id: number;

  @ApiProperty({
    example: '타코야끼 8알',
    description:
      '메뉴 이름. 되살린 메뉴는 현재 메뉴 값, 새로 만든 메뉴는 어제 스냅샷 값',
  })
  name: string;

  @ApiProperty({ example: 5000, description: '가격(원)', type: 'integer' })
  price: number;

  @ApiProperty({
    example: false,
    description: '오늘(KST) 품절인지. 품절로 바꾼 날이 오늘일 때만 true',
  })
  is_sold_out: boolean;
}

/** MENU-5 응답 */
export class ImportYesterdayMenusResponseDto {
  @ApiProperty({
    example: 3,
    type: 'integer',
    description:
      '처리한(되살리거나 새로 만들거나 이미 판매 중이던) 메뉴 수. 같은 메뉴를 가리키는 스냅샷은 하나로 센다. menus 의 길이',
  })
  imported_count: number;

  @ApiProperty({
    type: ImportedMenuDto,
    isArray: true,
    description:
      '처리한 메뉴. 메뉴 id 오름차순. 어제 세션이 없거나 스냅샷이 비면 빈 배열',
  })
  menus: ImportedMenuDto[];
}
