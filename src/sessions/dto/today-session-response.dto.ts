import { ApiProperty } from '@nestjs/swagger';
import type { StoreSessionStatus } from '../session.model.js';

const STORE_SESSION_STATUSES: StoreSessionStatus[] = [
  'preparing',
  'open',
  'closed',
];

export class TodaySessionMenuDto {
  @ApiProperty({
    example: 1,
    description: 'preparing 이면 메뉴 id, open·closed 면 세션 메뉴(스냅샷) id',
  })
  id: number;

  @ApiProperty({ example: '타코야끼 8알', description: '메뉴 이름' })
  name: string;
}

/** STORE-SESSION-1 응답 */
export class TodaySessionResponseDto {
  @ApiProperty({ example: 1, description: '영업 세션 id' })
  id: number;

  @ApiProperty({
    type: String,
    format: 'date',
    example: '2026-12-09',
    description: '세션 날짜(KST, YYYY-MM-DD)',
  })
  date: string;

  @ApiProperty({
    enum: STORE_SESSION_STATUSES,
    example: 'preparing',
    description: '영업 세션 상태. 새로 만든 세션은 preparing',
  })
  status: StoreSessionStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '행복아파트 정문 앞',
    description: '영업 위치 이름. 아직 정하지 않았으면 null',
  })
  location_label: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '11:00',
    description: '영업 시작 시간(HH:mm). 정하지 않았으면 null',
  })
  open_time: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '20:00',
    description: '영업 종료 시간(HH:mm). 정하지 않았으면 null',
  })
  close_time: string | null;

  @ApiProperty({ example: 2, description: 'menus 의 개수' })
  menu_count: number;

  @ApiProperty({
    type: TodaySessionMenuDto,
    isArray: true,
    description:
      'preparing 이면 트럭의 판매 중(is_active) 메뉴, open·closed 면 오픈 때 저장한 세션 메뉴 스냅샷. id 오름차순',
  })
  menus: TodaySessionMenuDto[];
}
