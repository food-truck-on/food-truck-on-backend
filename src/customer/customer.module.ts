import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { createCustomerThrottlerOptions } from './customer-rate-limit.js';
import { CustomerController } from './customer.controller.js';
import { CustomerRepository } from './customer.repository.js';
import { CustomerService } from './customer.service.js';

/**
 * 손님 화면 API(`/customer/*`). 인증이 없어 AuthModule 을 import 하지 않는다.
 * 손님 전용 조회는 CustomerRepository 가 직접 읽는다(다른 모듈이 이 모듈을 import 하지 않는다).
 * 공개 API 라 IP 당 요청 수를 제한한다(`CUSTOMER_RATE_LIMIT_PER_MINUTE`). 가드는 컨트롤러에 건다.
 * ThrottlerModule 은 전역이라 알림 구독 API(NotificationsModule)도 이 설정·저장소(같은 바구니)를 쓴다.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        createCustomerThrottlerOptions(
          config.get('CUSTOMER_RATE_LIMIT_PER_MINUTE', { infer: true }),
        ),
    }),
  ],
  controllers: [CustomerController],
  providers: [CustomerService, CustomerRepository],
})
export class CustomerModule {}
