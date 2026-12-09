import { ApiProperty } from '@nestjs/swagger';
import type { StoreSessionStatus } from '../../food-trucks/food-truck.model.js';

const SESSION_STATUSES: StoreSessionStatus[] = ['preparing', 'open', 'closed'];

/** CUSTOMER-2 메뉴 한 줄 */
export class FoodTruckDetailMenuDto {
  @ApiProperty({
    example: 1,
    description:
      '오늘 세션이 없거나 preparing 이면 메뉴 id, open·closed 면 세션 메뉴(오픈 때 저장한 스냅샷) id',
  })
  id: number;

  @ApiProperty({ example: '타코야끼 8알', description: '메뉴 이름' })
  name: string;

  @ApiProperty({ type: 'integer', example: 5000, description: '가격(원)' })
  price: number;

  @ApiProperty({
    example: false,
    description:
      '오늘(KST) 품절 여부. 스냅샷은 연결된 원본 메뉴로 판정하고, 원본이 지워졌으면 false',
  })
  is_sold_out: boolean;
}

/** CUSTOMER-2 응답. 오늘 정보가 없으면(세션 없음·위치 없음) status 부터 distance_m 까지 null. */
export class FoodTruckDetailResponseDto {
  @ApiProperty({ example: 1, description: '푸드트럭 id' })
  id: number;

  @ApiProperty({ example: '타코야끼 달인', description: '푸드트럭 이름' })
  name: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '겉바속촉 타코야끼를 굽습니다.',
    description: '푸드트럭 소개글. 없으면 null',
  })
  description: string | null;

  @ApiProperty({
    enum: SESSION_STATUSES,
    nullable: true,
    example: 'preparing',
    description:
      '오늘(KST) 영업 상태. 오늘 세션이 없거나 위치(좌표)를 정하지 않았으면 null',
  })
  status: StoreSessionStatus | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '행복아파트 정문 앞',
    description: '영업 위치 이름. 오늘 정보가 없으면 null',
  })
  location_label: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '16:00',
    description:
      '영업 시작 시간(HH:mm). 정하지 않았거나 오늘 정보가 없으면 null',
  })
  open_time: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '21:00',
    description:
      '영업 종료 시간(HH:mm). 정하지 않았거나 오늘 정보가 없으면 null',
  })
  close_time: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    example: 120,
    description:
      '요청 위치(lat, lng)에서의 거리(m, 반올림한 정수). lat·lng 를 보내지 않았거나 오늘 정보가 없으면 null',
  })
  distance_m: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 37.1234567,
    description: '영업 위치 위도. 오늘 정보가 없으면 null',
  })
  latitude: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 127.1234567,
    description: '영업 위치 경도. 오늘 정보가 없으면 null',
  })
  longitude: number | null;

  @ApiProperty({
    type: [FoodTruckDetailMenuDto],
    description:
      '메뉴(id 오름차순). 오늘 세션이 없거나 preparing 이면 트럭의 판매 중 메뉴, open·closed 면 오픈 때 저장한 세션 메뉴',
  })
  menus: FoodTruckDetailMenuDto[];
}
