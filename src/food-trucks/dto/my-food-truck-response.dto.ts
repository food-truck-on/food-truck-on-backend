import { ApiProperty } from '@nestjs/swagger';
import type { StoreSessionStatus } from '../food-truck.model.js';
import { FoodTruckResponseDto } from './food-truck-response.dto.js';

const STORE_SESSION_STATUSES: StoreSessionStatus[] = [
  'preparing',
  'open',
  'closed',
];

export class TodaySessionDto {
  @ApiProperty({
    enum: STORE_SESSION_STATUSES,
    example: 'preparing',
    description: '오늘 영업 세션 상태',
  })
  status: StoreSessionStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '행복아파트 정문 앞',
    description: '오늘 영업 위치 이름. 아직 정하지 않았으면 null',
  })
  location_label: string | null;

  @ApiProperty({
    example: 3,
    description: '오늘 세션에 담긴 메뉴(세션 메뉴 스냅샷) 개수',
  })
  menu_count: number;
}

export class MyFoodTruckResponseDto extends FoodTruckResponseDto {
  @ApiProperty({
    type: TodaySessionDto,
    nullable: true,
    description: '오늘(KST) 영업 세션 요약. 오늘 세션이 없으면 null',
  })
  today_session: TodaySessionDto | null;
}
