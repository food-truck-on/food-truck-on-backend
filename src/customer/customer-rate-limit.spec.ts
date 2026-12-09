import type { ExecutionContext } from '@nestjs/common';
import {
  CUSTOMER_RATE_LIMIT_MESSAGE,
  CUSTOMER_RATE_LIMIT_TTL_MS,
  createCustomerThrottlerOptions,
} from './customer-rate-limit.js';

function contextFor(handlerName: string): ExecutionContext {
  return {
    getClass: () => ({ name: 'CustomerController' }),
    getHandler: () => ({ name: handlerName }),
  } as unknown as ExecutionContext;
}

describe('createCustomerThrottlerOptions', () => {
  const options = createCustomerThrottlerOptions(60);
  if (Array.isArray(options)) {
    throw new Error('객체 형태 옵션이어야 한다');
  }

  it('1분 창에 받은 제한 수를 쓰는 기본(default) throttler 하나를 둔다', () => {
    expect(options.throttlers).toEqual([
      { ttl: CUSTOMER_RATE_LIMIT_TTL_MS, limit: 60 },
    ]);
    expect(CUSTOMER_RATE_LIMIT_TTL_MS).toBe(60_000);
  });

  it('429 메시지는 명세 문구다', () => {
    expect(options.errorMessage).toBe(
      '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
    );
    expect(options.errorMessage).toBe(CUSTOMER_RATE_LIMIT_MESSAGE);
  });

  it('키는 핸들러와 관계없이 IP 로만 정한다(nearby·상세 한 바구니)', () => {
    const generateKey = options.generateKey;
    if (!generateKey) {
      throw new Error('generateKey 가 있어야 한다');
    }

    const nearby = generateKey(contextFor('findNearby'), '1.2.3.4', 'default');
    const detail = generateKey(
      contextFor('findByShareSlug'),
      '1.2.3.4',
      'default',
    );
    const otherIp = generateKey(contextFor('findNearby'), '5.6.7.8', 'default');

    expect(nearby).toBe(detail);
    expect(nearby).not.toBe(otherIp);
  });
});
