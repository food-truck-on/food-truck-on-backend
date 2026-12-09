import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTruckOwnershipService } from './food-truck-ownership.service.js';
import { FoodTrucksController } from './food-trucks.controller.js';
import { FoodTrucksRepository } from './food-trucks.repository.js';
import { FoodTrucksService } from './food-trucks.service.js';

/**
 * 푸드트럭 API(`/food-trucks/*`). JwtAuthGuard 를 쓰려고 AuthModule 을 import 한다.
 * 하위 리소스(장소·메뉴·세션) 모듈이 소유자 확인을 쓰도록 저장소와 FoodTruckOwnershipService 를 export 한다.
 */
@Module({
  imports: [AuthModule],
  controllers: [FoodTrucksController],
  providers: [
    FoodTrucksService,
    FoodTrucksRepository,
    FoodTruckOwnershipService,
  ],
  exports: [FoodTrucksRepository, FoodTruckOwnershipService],
})
export class FoodTrucksModule {}
