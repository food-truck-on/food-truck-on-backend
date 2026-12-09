import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module.js';
import { validate } from './config/env.validation.js';
import { CustomerModule } from './customer/customer.module.js';
import { SupabaseModule } from './database/supabase.module.js';
import { FoodTrucksModule } from './food-trucks/food-trucks.module.js';
import { HealthModule } from './health/health.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { MenusModule } from './menus/menus.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { UsersApiModule } from './users/users-api.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    SupabaseModule,
    HealthModule,
    AuthModule,
    UsersApiModule,
    FoodTrucksModule,
    LocationsModule,
    MenusModule,
    SessionsModule,
    CustomerModule,
    NotificationsModule,
  ],
})
export class AppModule {}
