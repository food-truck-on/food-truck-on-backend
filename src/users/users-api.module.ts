import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * 사용자 API(`/users/*`).
 * UsersModule 은 저장소만 담고 AuthModule 이 그것을 import 한다.
 * 컨트롤러는 JwtAuthGuard(TokenService·UsersRepository 필요)를 쓰므로,
 * 순환 import 를 피하려고 AuthModule 을 import 하는 별도 모듈에 둔다.
 */
@Module({
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersApiModule {}
