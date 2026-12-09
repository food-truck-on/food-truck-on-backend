import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';

export const API_PREFIX = 'api/v1';
export const SWAGGER_PATH = 'api/docs';

export interface SetupAppOptions {
  /**
   * 서버 앞에서 믿을 프록시 수(`TRUST_PROXY_HOPS`). 주면 Express `trust proxy` 를 이 수로 켠다(0 이면 끔).
   * 안 주면 Express 기본(끔)을 둔다. main.ts 는 환경 변수 값을, e2e 는 시험할 값을 넘긴다.
   */
  trustProxyHops?: number;
}

/**
 * Express `trust proxy` 값. 0 이면 false(소켓 주소만 씀).
 * `true` 는 쓰지 않는다: `X-Forwarded-For` 맨 왼쪽(손님이 꾸밀 수 있는 값)을 IP 로 믿게 된다.
 * 숫자 n 이면 오른쪽에서 n 개(우리 프록시가 붙인 주소)만 건너뛰어 그 앞 주소를 손님 IP 로 쓴다.
 */
function toTrustProxySetting(hops: number): number | false {
  return hops === 0 ? false : hops;
}

/**
 * 전역 prefix·검증 파이프·예외 필터·Swagger 를 적용한다. main.ts 와 e2e 테스트가 같이 쓴다.
 * `trustProxyHops` 를 주면 Express `trust proxy` 도 설정한다(요청 수 제한이 `req.ip` 로 손님을 구분한다).
 */
export function setupApp(
  app: INestApplication,
  options: SetupAppOptions = {},
): void {
  if (options.trustProxyHops !== undefined) {
    // HTTP 어댑터는 Express(@nestjs/platform-express) 하나뿐이다.
    (app as NestExpressApplication).set(
      'trust proxy',
      toTrustProxySetting(options.trustProxyHops),
    );
  }
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('푸드트럭-온 API')
    .setDescription('푸드트럭-온 백엔드 API 문서')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(SWAGGER_PATH, app, document);
}
