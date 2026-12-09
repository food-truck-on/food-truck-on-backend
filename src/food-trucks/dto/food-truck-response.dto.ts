import { ApiProperty } from '@nestjs/swagger';

export class FoodTruckResponseDto {
  @ApiProperty({ example: 1, description: '푸드트럭 id' })
  id: number;

  @ApiProperty({
    example: '타코야끼 달인',
    description: '앞뒤 공백을 제거해 저장한 이름',
  })
  name: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '겉바속촉 타코야끼를 굽습니다.',
    description: '앞뒤 공백을 제거해 저장한 소개글. 없으면 null',
  })
  description: string | null;

  @ApiProperty({
    example: 'https://example.com/t/a1b2c3d4e5',
    description:
      '손님 공유 페이지 주소. 프론트 origin(OAUTH_REDIRECT_URI 의 origin) + `/t/{share_slug}`',
  })
  share_url: string;
}
