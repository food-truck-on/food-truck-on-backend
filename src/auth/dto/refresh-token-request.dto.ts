import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** 발급 토큰은 43자(32바이트 base64url). 큰 입력을 해시하지 않도록 상한을 둔다. */
export const REFRESH_TOKEN_MAX_LENGTH = 128;

export class RefreshTokenRequestDto {
  @ApiProperty({
    description: '로그인·재발급 때 받은 refresh token',
    maxLength: REFRESH_TOKEN_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(REFRESH_TOKEN_MAX_LENGTH)
  refresh_token: string;
}
