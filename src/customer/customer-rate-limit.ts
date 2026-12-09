import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';

/** 요청 수를 세는 시간 창(1분, 밀리초). 넘으면 같은 시간만큼 막는다(throttler 기본 blockDuration = ttl). */
export const CUSTOMER_RATE_LIMIT_TTL_MS = 60_000;

/** 429 응답 메시지 (`docs/API_SPEC.md` 6장) */
export const CUSTOMER_RATE_LIMIT_MESSAGE =
  '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';

/**
 * 429 응답 Swagger 표시. 손님 API(`CustomerController`)와 알림 구독 API(`NotificationsController`)가 같이 쓴다.
 */
export const TOO_MANY_REQUESTS_RESPONSE = {
  type: ErrorResponseDto,
  description:
    '요청 수 제한 초과: IP 당 1분 CUSTOMER_RATE_LIMIT_PER_MINUTE 회(기본 60, 손님 목록·상세·알림 구독 API 합산). code TOO_MANY_REQUESTS',
  headers: {
    'Retry-After': {
      description: '다시 요청할 수 있을 때까지 남은 초',
      schema: { type: 'integer' },
    },
  },
} as const;

/**
 * 손님 API(`CustomerController`) 요청 수 제한 설정.
 * - 손님은 IP(`req.ip`, Express `trust proxy` 반영)로 구분한다(throttler 기본 tracker).
 * - 키에 클래스·핸들러 이름을 넣지 않아 nearby·상세 호출을 한 바구니로 센다
 *   (기본 키는 `클래스-핸들러-이름` 이라 엔드포인트마다 따로 센다).
 * - ThrottlerModule 은 전역 모듈이라 이 설정·저장소는 앱에 하나다. 알림 구독 API(`NotificationsController`)도
 *   같은 `ThrottlerGuard` 를 걸어 같은 키(`customer:default:<IP>`)로, 즉 손님 API 와 한 바구니로 센다.
 * - throttler 이름은 기본(`default`)으로 둔다. 다른 이름이면 헤더가 `Retry-After-<이름>` 으로 바뀐다.
 */
export function createCustomerThrottlerOptions(
  limitPerMinute: number,
): ThrottlerModuleOptions {
  return {
    throttlers: [
      {
        ttl: CUSTOMER_RATE_LIMIT_TTL_MS,
        limit: limitPerMinute,
      },
    ],
    errorMessage: CUSTOMER_RATE_LIMIT_MESSAGE,
    generateKey: (_context, tracker, throttlerName) =>
      `customer:${throttlerName}:${tracker}`,
  };
}
