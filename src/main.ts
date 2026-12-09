import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { setupApp } from './app.setup.js';
import type { EnvironmentVariables } from './config/env.validation.js';
import { PushDeliveryWorker } from './notifications/push-delivery.worker.js';
import { SubscriptionRetentionService } from './notifications/subscription-retention.service.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // 종료 신호(SIGTERM 등)에도 모듈 종료 훅을 돌린다: 발송 작업자가 진행 중인 배치를 잠시 기다린다.
  app.enableShutdownHooks();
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
  // 오픈 알림 발송 큐 처리: 지금 한 번, 그 뒤 2초마다(재시작 전에 남은 발송도 이어서 보낸다).
  app.get(PushDeliveryWorker).start();
}
await bootstrap();
