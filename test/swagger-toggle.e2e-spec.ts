import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp, type SetupAppOptions } from '../src/app.setup.js';

/** Swagger UI·JSON·YAML 문서와 UI 정적 자원 경로 */
const SWAGGER_PATHS = [
  '/api/docs',
  '/api/docs/',
  '/api/docs-json',
  '/api/docs-yaml',
  '/api/docs/swagger-ui.css',
  '/api/docs/swagger-ui-bundle.js',
  '/api/docs/swagger-ui-init.js',
];

async function createApp(options: SetupAppOptions): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  setupApp(app, options);
  await app.init();
  return app;
}

describe('Swagger 켜기·끄기 (e2e)', () => {
  describe.each([
    ['swaggerEnabled 를 주지 않으면(기본값)', {}],
    ['swaggerEnabled 가 false 면', { swaggerEnabled: false }],
  ])('%s', (_label, options: SetupAppOptions) => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await createApp(options);
    });

    afterAll(async () => {
      await app.close();
    });

    // 전역 prefix(api/v1) 밖 경로라 Nest 404 핸들러가 아니라 Express 기본 404(HTML)가 답한다.
    // 문서 내용(Swagger UI·OpenAPI JSON)이 나가지 않는 것만 확인한다.
    it.each(SWAGGER_PATHS)(
      'GET %s 는 404 이고 문서를 주지 않는다',
      async (path) => {
        const res = await request(app.getHttpServer()).get(path);

        expect(res.status).toBe(404);
        // 기본 404 HTML 은 요청 경로를 그대로 담으므로 경로 문자열이 아니라 문서 내용으로 확인한다.
        expect(res.headers['content-type']).not.toMatch(/css|javascript|json|yaml/);
        expect(res.text).toContain('Cannot GET');
        expect(res.text).not.toContain('SwaggerUIBundle');
        expect(res.text).not.toContain('openapi');
      },
    );

    it('다른 API 는 그대로 동작한다', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    });
  });

  describe('swaggerEnabled 가 true 면', () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await createApp({ swaggerEnabled: true });
    });

    afterAll(async () => {
      await app.close();
    });

    it('GET /api/docs 는 200 으로 Swagger UI 를 연다', async () => {
      const res = await request(app.getHttpServer()).get('/api/docs');

      expect(res.status).toBe(200);
      expect(res.text).toContain('swagger');
    });

    it('GET /api/docs-json 은 200 으로 OpenAPI 문서를 준다', async () => {
      const res = await request(app.getHttpServer()).get('/api/docs-json');

      expect(res.status).toBe(200);
      expect(res.body.paths).toHaveProperty('/api/v1/health');
    });
  });
});
