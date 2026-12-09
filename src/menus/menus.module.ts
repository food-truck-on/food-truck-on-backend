import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTrucksModule } from '../food-trucks/food-trucks.module.js';
import { MenusController } from './menus.controller.js';
import { MenusRepository } from './menus.repository.js';
import { MenusService } from './menus.service.js';

/**
 * 메뉴 API(`/food-trucks/:foodTruckId/menus`).
 * JwtAuthGuard 를 쓰려고 AuthModule 을, 소유자 확인을 쓰려고 FoodTrucksModule 을 import 한다.
 * 영업 세션 모듈이 판매 중 메뉴를 읽도록 MenusRepository 를 export 한다.
 */
@Module({
  imports: [AuthModule, FoodTrucksModule],
  controllers: [MenusController],
  providers: [MenusService, MenusRepository],
  exports: [MenusRepository],
})
export class MenusModule {}
