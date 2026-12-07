import { ApiProperty } from '@nestjs/swagger';

export class TokenPairResponseDto {
  @ApiProperty({ description: '새 access token (JWT, 기본 1시간)' })
  access_token: string;

  @ApiProperty({
    description:
      '새 refresh token (기본 14일). 이전 refresh token 은 무효화된다.',
  })
  refresh_token: string;
}
