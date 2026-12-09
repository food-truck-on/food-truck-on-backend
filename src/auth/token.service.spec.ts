import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TokenService } from './token.service.js';

const SECRET = 'unit-test-secret-0123456789abcdefgh';

function createService(expiresIn = '1h', ttlDays = 14): TokenService {
  const jwt = new JwtService({
    secret: SECRET,
    verifyOptions: { algorithms: ['HS256'] },
  });
  const config = new ConfigService({
    JWT_ACCESS_EXPIRES_IN: expiresIn,
    REFRESH_TOKEN_TTL_DAYS: ttlDays,
  });
  return new TokenService(jwt, config as never);
}

describe('TokenService', () => {
  let service: TokenService;

  beforeEach(() => {
    service = createService();
  });

  it('access token 은 HS256, sub 는 사용자 id 문자열, 만료는 설정값(1h)이다', async () => {
    const token = await service.signAccessToken(42);
    const [header] = token.split('.');
    const decoded = new JwtService().decode<{
      sub: string;
      iat: number;
      exp: number;
    }>(token);

    expect(
      JSON.parse(Buffer.from(header, 'base64url').toString()),
    ).toMatchObject({ alg: 'HS256' });
    expect(decoded.sub).toBe('42');
    expect(decoded.exp - decoded.iat).toBe(60 * 60);
  });

  it('발급한 access token 을 검증하면 사용자 id 를 돌려준다', async () => {
    const token = await service.signAccessToken(7);

    await expect(service.verifyAccessToken(token)).resolves.toBe(7);
  });

  it('만료된 access token 은 401', async () => {
    const expired = await new JwtService({ secret: SECRET }).signAsync({
      sub: '1',
      exp: Math.floor(Date.now() / 1000) - 10,
    });

    await expect(service.verifyAccessToken(expired)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('다른 키로 서명한 access token 은 401', async () => {
    const forged = await new JwtService({
      secret: 'other-secret-0123456789abcdefghij',
    }).signAsync({
      sub: '1',
    });

    await expect(service.verifyAccessToken(forged)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('형식이 깨진 토큰은 401', async () => {
    await expect(service.verifyAccessToken('not-a-jwt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([{}, { sub: 'abc' }, { sub: '0' }, { sub: 1 }])(
    'sub 가 올바른 사용자 id 문자열이 아니면 401 (%o)',
    async (payload) => {
      const token = await new JwtService({ secret: SECRET }).signAsync(payload);

      await expect(service.verifyAccessToken(token)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    },
  );

  it('refresh token 은 32바이트 base64url 이고 해시는 SHA-256 hex 이다', () => {
    const now = new Date('2026-12-07T00:00:00.000Z');
    const issued = service.generateRefreshToken(now);

    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.hash).toBe(service.hashRefreshToken(issued.token));
    expect(issued.expiresAt.toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });

  it('refresh token 은 매번 다르고, 해시는 같은 입력에 같은 값이다', () => {
    const a = service.generateRefreshToken();
    const b = service.generateRefreshToken();

    expect(a.token).not.toBe(b.token);
    expect(service.hashRefreshToken('same')).toBe(
      service.hashRefreshToken('same'),
    );
    expect(service.hashRefreshToken('same')).not.toBe(
      service.hashRefreshToken('other'),
    );
  });

  it('refresh token 만료 일수는 설정값을 따른다', () => {
    const now = new Date('2026-12-07T00:00:00.000Z');

    expect(
      createService('1h', 1).generateRefreshToken(now).expiresAt.toISOString(),
    ).toBe('2026-12-08T00:00:00.000Z');
  });
});
