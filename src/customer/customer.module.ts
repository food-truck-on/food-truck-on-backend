import { Module } from '@nestjs/common';
import { CustomerController } from './customer.controller.js';
import { CustomerRepository } from './customer.repository.js';
import { CustomerService } from './customer.service.js';

/**
 * 손님 화면 API(`/customer/*`). 인증이 없어 AuthModule 을 import 하지 않는다.
 * 손님 전용 조회는 CustomerRepository 가 직접 읽는다(다른 모듈이 이 모듈을 import 하지 않는다).
 */
@Module({
  controllers: [CustomerController],
  providers: [CustomerService, CustomerRepository],
})
export class CustomerModule {}
