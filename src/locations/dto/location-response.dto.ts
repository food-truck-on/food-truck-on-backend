import { ApiProperty } from '@nestjs/swagger';

export class LocationResponseDto {
  @ApiProperty({ example: 1, description: '장소 id' })
  id: number;

  @ApiProperty({
    example: '행복아파트 정문',
    description: '앞뒤 공백을 제거해 저장한 이름',
  })
  name: string;

  @ApiProperty({
    example: '행복아파트 정문 앞',
    description: '앞뒤 공백을 제거해 저장한 주소',
  })
  address: string;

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
}
