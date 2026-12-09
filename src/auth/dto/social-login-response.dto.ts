import { ApiProperty } from '@nestjs/swagger';

export class SocialLoginUserDto {
  @ApiProperty({ example: 1, description: '사용자 id' })
  id: number;

  @ApiProperty({
    example: '사장님',
    description: '가입할 때 제공자에서 받은 닉네임. 없으면 "사장님"',
  })
  nickname: string;
}

export class SocialLoginResponseDto {
  @ApiProperty({ description: 'access token (JWT, 기본 1시간)' })
  access_token: string;

  @ApiProperty({
    description:
      'refresh token (기본 14일). 이전에 발급된 refresh token 은 무효화된다.',
  })
  refresh_token: string;

  @ApiProperty({ type: SocialLoginUserDto })
  user: SocialLoginUserDto;

  @ApiProperty({ description: '이번 요청에서 가입했으면 true' })
  is_new_user: boolean;
}
