import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { setupApp } from './app.setup.js';
import type { EnvironmentVariables } from './config/env.validation.js';
import { SubscriptionRetentionService } from './notifications/subscription-retention.service.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config =
    app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
  setupApp(app, {
    trustProxyHops: config.get('TRUST_PROXY_HOPS', { infer: true }),
    corsOrigins: config.get('CORS_ORIGINS', { infer: true }),
    swaggerEnabled: config.get('SWAGGER_ENABLED', { infer: true }),
  });
  await app.listen(config.get('PORT', { infer: true }));
  // 오래된 알림 구독 정리: 지금 한 번, 그 뒤 24시간마다(실패해도 서버는 계속 돈다).
  app.get(SubscriptionRetentionService).start();
}
await bootstrap();
