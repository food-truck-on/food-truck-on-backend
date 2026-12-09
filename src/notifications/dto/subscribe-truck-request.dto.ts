import {
  PushSubscriptionDto,
  SubscriptionField,
} from './push-subscription.dto.js';

/** NOTIFICATION-1 본문 */
export class SubscribeTruckRequestDto {
  @SubscriptionField()
  subscription: PushSubscriptionDto;
}
