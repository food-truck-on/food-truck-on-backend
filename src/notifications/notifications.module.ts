import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';

/**
 * 웹 푸시 오픈 알림 구독(`/customer/...subscribe`, `/customer/notifications/*`). 인증이 없어 AuthModule 을 import 하지 않는다.
 * 요청 수 제한은 CustomerModule 이 등록한 전역 ThrottlerModule 을 그대로 쓴다(손님 API 와 한 바구니).
 * 트럭 존재 확인은 NotificationsRepository 가 직접 읽는다(다른 모듈을 import 하지 않는다).
 */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsRepository],
})
export class NotificationsModule {}
