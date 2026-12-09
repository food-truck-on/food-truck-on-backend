import { ApiProperty } from '@nestjs/swagger';
import { PUSH_ENDPOINT_MAX_LENGTH } from '../push-subscription-format.js';
import { IsPushEndpoint } from './push-subscription.dto.js';

/** 구독 해지(NOTIFICATION-3·5) 본문. 구독할 때의 `subscription.endpoint` 와 같은 값 */
export class UnsubscribeRequestDto {
  @ApiProperty({
    example: 'https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE...',
    maxLength: PUSH_ENDPOINT_MAX_LENGTH,
    description: '구독할 때 보낸 subscription.endpoint (같은 형식 검사)',
  })
  @IsPushEndpoint()
  endpoint: string;
}
