export interface EnvironmentVariables {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  PORT: number;
}

const DEFAULT_PORT = 3000;

function requireString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`환경 변수 ${key} 가 설정되지 않았습니다.`);
  }
  return value;
}

function parsePort(value: unknown): number {
  if (value === undefined || value === '') {
    return DEFAULT_PORT;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('환경 변수 PORT 는 1~65535 사이의 정수여야 합니다.');
  }
  return port;
}

export function validate(
  config: Record<string, unknown>,
): EnvironmentVariables & Record<string, unknown> {
  return {
    ...config,
    SUPABASE_URL: requireString(config, 'SUPABASE_URL'),
    SUPABASE_SERVICE_ROLE_KEY: requireString(
      config,
      'SUPABASE_SERVICE_ROLE_KEY',
    ),
    PORT: parsePort(config.PORT),
  };
}
