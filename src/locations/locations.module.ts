import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTrucksModule } from '../food-trucks/food-trucks.module.js';
import { LocationsController } from './locations.controller.js';
import { LocationsRepository } from './locations.repository.js';
import { LocationsService } from './locations.service.js';

/**
 * 자주 가는 장소 API(`/food-trucks/:foodTruckId/locations`).
 * JwtAuthGuard 를 쓰려고 AuthModule 을, 소유자 확인을 쓰려고 FoodTrucksModule 을 import 한다.
 */
@Module({
  imports: [AuthModule, FoodTrucksModule],
  controllers: [LocationsController],
  providers: [LocationsService, LocationsRepository],
})
export class LocationsModule {}
