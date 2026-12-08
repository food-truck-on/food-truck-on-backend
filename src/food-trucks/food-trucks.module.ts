import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FoodTrucksController } from './food-trucks.controller.js';
import { FoodTrucksRepository } from './food-trucks.repository.js';
import { FoodTrucksService } from './food-trucks.service.js';

/** 푸드트럭 API(`/food-trucks/*`). JwtAuthGuard 를 쓰려고 AuthModule 을 import 한다. */
@Module({
  imports: [AuthModule],
  controllers: [FoodTrucksController],
  providers: [FoodTrucksService, FoodTrucksRepository],
})
export class FoodTrucksModule {}
