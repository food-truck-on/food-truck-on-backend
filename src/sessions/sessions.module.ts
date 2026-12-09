import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTrucksModule } from '../food-trucks/food-trucks.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { MenusModule } from '../menus/menus.module.js';
import { SessionOwnershipService } from './session-ownership.service.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsRepository } from './sessions.repository.js';
import { SessionsService } from './sessions.service.js';

/**
 * 영업 세션 API(`/food-trucks/:foodTruckId/sessions/*`, 이후 `/sessions/:sessionId/*`).
 * JwtAuthGuard 를 쓰려고 AuthModule 을, 트럭 소유자 확인을 쓰려고 FoodTrucksModule 을,
 * 판매 중 메뉴를 읽으려고 MenusModule 을, 세션 위치의 장소를 확인하려고 LocationsModule 을 import 한다.
 * (LocationsModule 은 SessionsModule 을 import 하지 않으므로 순환이 없다.)
 * 세션 경로 API 가 세션 소유자 확인을 쓰도록 저장소와 SessionOwnershipService 를 export 한다.
 */
@Module({
  imports: [AuthModule, FoodTrucksModule, MenusModule, LocationsModule],
  controllers: [SessionsController],
  providers: [SessionsService, SessionsRepository, SessionOwnershipService],
  exports: [SessionsRepository, SessionOwnershipService],
})
export class SessionsModule {}
