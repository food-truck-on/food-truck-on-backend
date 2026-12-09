import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AUTH_PROVIDERS, type AuthProvider } from '../../users/user.model.js';

/** 인가 코드는 보통 수백 자 이하다. 큰 입력을 제공자에 그대로 넘기지 않도록 상한을 둔다. */
export const PROVIDER_TOKEN_MAX_LENGTH = 2048;

export class SocialLoginRequestDto {
  @ApiProperty({ enum: AUTH_PROVIDERS, example: 'kakao' })
  @IsIn(AUTH_PROVIDERS, {
    message: `provider 는 ${AUTH_PROVIDERS.join(', ')} 중 하나여야 합니다.`,
  })
  provider: AuthProvider;

  @ApiProperty({
    description:
      'OAuth 인가 코드(code). 제공자 access token 이 아니다. 한 번만 쓸 수 있다.',
    maxLength: PROVIDER_TOKEN_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PROVIDER_TOKEN_MAX_LENGTH)
  provider_token: string;
}
