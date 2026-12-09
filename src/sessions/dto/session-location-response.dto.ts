import { ApiProperty } from '@nestjs/swagger';

/** LOCATION-4 응답 */
export class SessionLocationResponseDto {
  @ApiProperty({ example: 1, description: '영업 세션 id' })
  session_id: number;

  @ApiProperty({
    example: '행복아파트 정문 앞',
    description: '앞뒤 공백을 제거해 저장한 영업 위치 이름',
  })
  location_label: string;

  @ApiProperty({
    example: 37.1234567,
    description: '위도 (소수 7자리로 저장된 값)',
  })
  latitude: number;

  @ApiProperty({
    example: 127.1234567,
    description: '경도 (소수 7자리로 저장된 값)',
  })
  longitude: number;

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
}
