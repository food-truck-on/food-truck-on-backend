import { ApiProperty } from '@nestjs/swagger';

/** NOTIFICATION-4 응답 */
export class VapidPublicKeyResponseDto {
  @ApiProperty({
    example:
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    description:
      '서버의 VAPID 공개키(base64url). 브라우저 `pushManager.subscribe({ applicationServerKey })` 에 넣는다',
  })
  public_key: string;
}
