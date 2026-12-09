import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { setupApp } from './app.setup.js';
import type { EnvironmentVariables } from './config/env.validation.js';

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
}
await bootstrap();
