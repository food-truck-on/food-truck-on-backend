import { ApiProperty } from '@nestjs/swagger';

/** STORE-SESSION-2 응답 */
export class OpenSessionResponseDto {
  @ApiProperty({ example: 1, description: '영업 세션 id' })
  id: number;

  @ApiProperty({ enum: ['open'], example: 'open', description: '항상 open' })
  status: 'open';

  @ApiProperty({
    example: '2026-09-05T02:00:00.000Z',
    description: '오픈 시각(ISO 8601, UTC)',
  })
  opened_at: string;

  @ApiProperty({
    example: 'https://app.example.com/t/a1b2c3d4e5',
    description:
      '손님 공유 페이지 주소. 프론트 origin(OAUTH_REDIRECT_URI 의 origin) + `/t/{share_slug}`',
  })
  share_url: string;
}
