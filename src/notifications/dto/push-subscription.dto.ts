import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsObject,
  ValidateBy,
  ValidateNested,
  type ValidationOptions,
} from 'class-validator';
import {
  AUTH_SECRET_BYTES,
  P256DH_BYTES,
  PUSH_ENDPOINT_MAX_LENGTH,
  PUSH_SERVICE_HOSTS,
  PUSH_SERVICE_HOST_SUFFIXES,
  isAllowedPushEndpoint,
  isBase64UrlOfLength,
  isP256PublicKey,
} from '../push-subscription-format.js';

/** 허용 호스트 설명(Swagger·오류 메시지 공통) */
const ALLOWED_HOSTS_TEXT = [
  ...PUSH_SERVICE_HOSTS,
  ...PUSH_SERVICE_HOST_SUFFIXES.map((suffix) => `*${suffix}`),
].join(', ');

/**
 * 푸시 endpoint 검사(`isAllowedPushEndpoint`). 메시지에 받은 값을 넣지 않는다.
 * 중첩 DTO 에서는 ValidationPipe 가 메시지 앞에 부모 경로(`subscription.`)를 붙인다.
 */
export function IsPushEndpoint(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isPushEndpoint',
      validator: { validate: (value: unknown) => isAllowedPushEndpoint(value) },
    },
    {
      message: `endpoint 는 ${PUSH_ENDPOINT_MAX_LENGTH}자 이하의 푸시 서비스 https 주소여야 합니다. (허용 호스트: ${ALLOWED_HOSTS_TEXT})`,
      ...options,
    },
  );
}

/** base64url(패딩 없음)이고 디코드하면 `bytes` 바이트인지 검사. 메시지에 받은 값을 넣지 않는다. */
function IsBase64UrlBytes(bytes: number, field: string): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isBase64UrlBytes',
      constraints: [bytes],
      validator: {
        validate: (value: unknown) => isBase64UrlOfLength(value, bytes),
      },
    },
    {
      message: `${field} 는 디코드하면 ${bytes}바이트인 base64url(패딩 없음) 문자열이어야 합니다.`,
    },
  );
}

/** `PushSubscription.toJSON().keys` */
export class PushSubscriptionKeysDto {
  @ApiProperty({
    example:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    description:
      '브라우저 공개키(P-256). base64url(패딩 없음), 디코드 65바이트',
  })
  @ValidateBy(
    {
      name: 'isP256PublicKey',
      validator: { validate: (value: unknown) => isP256PublicKey(value) },
    },
    {
      message: `p256dh 는 디코드하면 ${P256DH_BYTES}바이트인 base64url(패딩 없음) P-256 공개키(0x04 로 시작하는 곡선 위의 점)여야 합니다.`,
    },
  )
  p256dh: string;

  @ApiProperty({
    example: 'tBHItJI5svbpez7KI4CCXg',
    description: '인증 비밀. base64url(패딩 없음), 디코드 16바이트',
  })
  @IsBase64UrlBytes(AUTH_SECRET_BYTES, 'auth')
  auth: string;
}

/**
 * 브라우저 `PushSubscription.toJSON()` 모양. `expirationTime` 등 다른 필드는 받지 않고 버린다(전역 whitelist).
 */
export class PushSubscriptionDto {
  @ApiProperty({
    example: 'https://fcm.googleapis.com/fcm/send/c1KrmpTuRm4:APA91bE...',
    maxLength: PUSH_ENDPOINT_MAX_LENGTH,
    description: `푸시 서비스 주소(브라우저가 준 표준형 그대로). https, 포트·사용자 정보 없음, ${PUSH_ENDPOINT_MAX_LENGTH}자 이하, 허용 호스트: ${ALLOWED_HOSTS_TEXT}`,
  })
  @IsPushEndpoint()
  endpoint: string;

  @ApiProperty({ type: PushSubscriptionKeysDto })
  @IsDefined({ message: 'keys 가 필요합니다.' })
  @IsObject({ message: 'keys 는 객체여야 합니다.' })
  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys: PushSubscriptionKeysDto;
}

/** 본문의 `subscription` 필드 공통 검사(필수 객체 + 중첩 검사) */
export function SubscriptionField(): PropertyDecorator {
  return applyDecorators(
    ApiProperty({
      type: PushSubscriptionDto,
      description: '브라우저 `PushSubscription.toJSON()` 결과',
    }),
    IsDefined({ message: 'subscription 이 필요합니다.' }),
    IsObject({ message: 'subscription 은 객체여야 합니다.' }),
    ValidateNested(),
    Type(() => PushSubscriptionDto),
  );
}
