import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';
import { OpenNotificationService } from './open-notification.service.js';
import { PushDeliveriesRepository } from './push-deliveries.repository.js';
import { PushDeliveryWorker } from './push-delivery.worker.js';
import { PUSH_SENDER, webPushSender } from './push-sender.js';
import { SubscriptionRetentionRepository } from './subscription-retention.repository.js';
import { SubscriptionRetentionService } from './subscription-retention.service.js';

/**
 * 웹 푸시 오픈 알림 구독(`/customer/...subscribe`, `/customer/notifications/*`)과 오픈 알림 발송.
 * 인증이 없어 AuthModule 을 import 하지 않는다.
 * 요청 수 제한은 CustomerModule 이 등록한 전역 ThrottlerModule 을 그대로 쓴다(손님 API 와 한 바구니).
 * 트럭 존재 확인은 NotificationsRepository 가 직접 읽는다(다른 모듈을 import 하지 않는다).
 * 오픈 알림 발송 예약(OpenNotificationService)을 SessionsModule 이 쓰도록 export 한다(이 모듈은 SessionsModule 을 import 하지 않아 순환이 없다).
 * 예약한 발송은 발송 큐(PushDeliveriesRepository)에 쌓이고 PushDeliveryWorker 가 보낸다.
 * 발송기(`PUSH_SENDER`)는 기본이 web-push 이고, 테스트에서 가짜로 바꾼다.
 * 발송 작업자도 main.ts 가 서버를 띄운 뒤 `start()` 로 시작한다(모듈만 띄우는 e2e 에서는 돌지 않는다).
 * 오래된 구독 정리(SubscriptionRetentionService)는 main.ts 가 서버를 띄운 뒤 `start()` 로 시작한다
 * (모듈만 띄우는 e2e 에서는 돌지 않는다).
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsRepository,
    OpenNotificationService,
    PushDeliveriesRepository,
    PushDeliveryWorker,
    SubscriptionRetentionRepository,
    SubscriptionRetentionService,
    { provide: PUSH_SENDER, useValue: webPushSender },
  ],
  exports: [OpenNotificationService],
})
export class NotificationsModule {}
