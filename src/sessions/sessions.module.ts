import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTrucksModule } from '../food-trucks/food-trucks.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { MenusModule } from '../menus/menus.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SessionMenuImportService } from './session-menu-import.service.js';
import { SessionMenusController } from './session-menus.controller.js';
import { SessionOwnershipService } from './session-ownership.service.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsRepository } from './sessions.repository.js';
import { SessionsService } from './sessions.service.js';

/**
 * 영업 세션 API(`/food-trucks/:foodTruckId/sessions/*`, `/sessions/:sessionId/*`)와
 * 어제 메뉴 가져오기(MENU-5, `/sessions/:sessionId/menus/import-yesterday`).
 * JwtAuthGuard 를 쓰려고 AuthModule 을, 트럭 소유자 확인과 오픈 응답의 share_url 용 트럭 조회
 * (FoodTrucksRepository)를 쓰려고 FoodTrucksModule 을, 메뉴를 읽고 되살리거나 만들려고 MenusModule 을,
 * 세션 위치의 장소를 확인하려고 LocationsModule 을, 오픈 직후 구독자에게 알림을 보내려고 NotificationsModule 을 import 한다.
 * (FoodTrucksModule·MenusModule·LocationsModule·NotificationsModule 은 SessionsModule 을 import 하지 않으므로 순환이 없다.)
 * 세션 경로 API 가 세션 소유자 확인을 쓰도록 저장소와 SessionOwnershipService 를 export 한다.
 */
@Module({
  imports: [
    AuthModule,
    FoodTrucksModule,
    MenusModule,
    LocationsModule,
    NotificationsModule,
  ],
  controllers: [SessionsController, SessionMenusController],
  providers: [
    SessionsService,
    SessionsRepository,
    SessionOwnershipService,
    SessionMenuImportService,
  ],
  exports: [SessionsRepository, SessionOwnershipService],
})
export class SessionsModule {}
