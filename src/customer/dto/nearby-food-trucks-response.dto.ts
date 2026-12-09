import { ApiProperty } from '@nestjs/swagger';
import { NEARBY_SESSION_STATUSES } from '../customer.model.js';
import type { NearbySessionStatus } from '../customer.model.js';

/** CUSTOMER-1 목록 항목 */
export class NearbyFoodTruckDto {
  @ApiProperty({ example: 1, description: '푸드트럭 id' })
  id: number;

  @ApiProperty({
    example: 'takoyaki-dalin',
    description:
      '트럭의 공유 식별자. CUSTOMER-2 와 공유 페이지(/t/:slug)에 쓴다',
  })
  share_slug: string;

  @ApiProperty({ example: '타코야끼 달인', description: '푸드트럭 이름' })
  name: string;

  @ApiProperty({
    enum: NEARBY_SESSION_STATUSES,
    example: 'open',
    description: '오늘 영업 상태. preparing(준비 중) 또는 open(영업 중)',
  })
  status: NearbySessionStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '행복아파트 정문 앞',
    description: '영업 위치 이름',
  })
  location_label: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '16:00',
    description: '영업 시작 시간(HH:mm). 정하지 않았으면 null',
  })
  open_time: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '21:00',
    description: '영업 종료 시간(HH:mm). 정하지 않았으면 null',
  })
  close_time: string | null;

  @ApiProperty({
    type: 'integer',
    example: 120,
    description: '요청 위치에서의 거리(m, 반올림한 정수)',
  })
  distance_m: number;

  @ApiProperty({ example: 37.1234567, description: '영업 위치 위도' })
  latitude: number;

  @ApiProperty({ example: 127.1234567, description: '영업 위치 경도' })
  longitude: number;
}

/** CUSTOMER-1 응답 */
export class NearbyFoodTrucksResponseDto {
  @ApiProperty({
    example: 2,
    description:
      '반경 안 트럭 전체 수. 200개를 넘으면 food_trucks 개수(200)보다 클 수 있다',
  })
  total: number;

  @ApiProperty({
    example: 1,
    description: '반경 안 트럭 전체 중 status 가 open 인 수',
  })
  open_count: number;

  @ApiProperty({
    type: [NearbyFoodTruckDto],
    description:
      '반경 안의 트럭. distance_m 오름차순, 같으면 id 오름차순. 200개를 넘으면 가까운 200개만 담는다',
  })
  food_trucks: NearbyFoodTruckDto[];
}
