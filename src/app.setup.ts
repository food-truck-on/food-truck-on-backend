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
  /**
   * 브라우저 호출을 허용할 프론트 출처 목록(`CORS_ORIGINS`). 주면 CORS 를 켜고, 안 주면 CORS 를 켜지 않는다.
   * main.ts 는 환경 변수 값을, CORS e2e 는 시험할 값을 넘긴다(다른 e2e 는 넘기지 않는다).
   */
  corsOrigins?: string[];
  /**
   * Swagger UI(`/api/docs`)·JSON 문서(`/api/docs-json`)·YAML 문서(`/api/docs-yaml`)를 열지 여부(`SWAGGER_ENABLED`). 기본 false(닫힘).
   * main.ts 는 환경 변수 값을, Swagger 문서를 확인하는 e2e 는 true 를 넘긴다.
   * 꺼져 있어도 컨트롤러·DTO 의 Swagger 데코레이터는 그대로 두고 문서만 만들지 않는다.
   */
  swaggerEnabled?: boolean;
}

/**
 * CORS 허용 메서드. 컨트롤러가 실제로 쓰는 메서드만 둔다.
 * 새 메서드를 쓰는 라우트를 추가하면 여기에도 넣는다(test/cors.e2e-spec.ts 가 확인한다).
 * preflight 용 OPTIONS 는 cors 미들웨어가 직접 204 로 답한다.
 */
export const CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
/** 프론트가 보내는 요청 헤더. 인증은 `Authorization: Bearer` 헤더로 하고 쿠키는 쓰지 않는다. */
const CORS_ALLOWED_HEADERS = ['Authorization', 'Content-Type'];
/**
 * 브라우저 JS 가 읽을 수 있게 노출할 응답 헤더. 손님 API 요청 수 제한(@nestjs/throttler)이 붙이는 헤더다.
 * throttler 가 이름 없는 하나(`default`)뿐이라 이름 접미사(`-<name>`)가 붙지 않는다(customer-rate-limit.ts).
 */
const CORS_EXPOSED_HEADERS = [
  'Retry-After',
  'X-RateLimit-Limit',
  'X-RateLimit-Remaining',
  'X-RateLimit-Reset',
];
/** 브라우저가 preflight 결과를 기억하는 시간(초) */
const CORS_MAX_AGE_SECONDS = 600;

/**
 * Express `trust proxy` 값. 0 이면 false(소켓 주소만 씀).
 * `true` 는 쓰지 않는다: `X-Forwarded-For` 맨 왼쪽(손님이 꾸밀 수 있는 값)을 IP 로 믿게 된다.
 * 숫자 n 이면 오른쪽에서 n 개(우리 프록시가 붙인 주소)만 건너뛰어 그 앞 주소를 손님 IP 로 쓴다.
 */
function toTrustProxySetting(hops: number): number | false {
  return hops === 0 ? false : hops;
}

/**
 * 전역 prefix·검증 파이프·예외 필터를 적용하고, `swaggerEnabled` 가 true 일 때만 Swagger 문서를 연다. main.ts 와 e2e 테스트가 같이 쓴다.
 * `trustProxyHops` 를 주면 Express `trust proxy` 도 설정한다(요청 수 제한이 `req.ip` 로 손님을 구분한다).
 * `corsOrigins` 를 주면 그 출처에만 CORS 헤더를 붙인다(목록에 없는 출처는 헤더 없이 응답해 브라우저가 막는다).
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
  if (options.corsOrigins !== undefined) {
    // 쿠키를 쓰지 않으므로 credentials 는 끈다(Access-Control-Allow-Credentials 를 보내지 않는다).
    app.enableCors({
      origin: options.corsOrigins,
      methods: CORS_METHODS,
      allowedHeaders: CORS_ALLOWED_HEADERS,
      exposedHeaders: CORS_EXPOSED_HEADERS,
      credentials: false,
      maxAge: CORS_MAX_AGE_SECONDS,
    });
  }
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());

  if (options.swaggerEnabled === true) {
    setupSwagger(app);
  }
}

/** Swagger UI 를 `SWAGGER_PATH` 에, JSON 문서를 `${SWAGGER_PATH}-json` 에, YAML 문서를 `${SWAGGER_PATH}-yaml` 에 연다. */
function setupSwagger(app: INestApplication): void {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('푸드트럭-온 API')
    .setDescription('푸드트럭-온 백엔드 API 문서')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(SWAGGER_PATH, app, document);
}
