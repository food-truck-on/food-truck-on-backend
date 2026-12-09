/** 브라우저 푸시 구독(`PushSubscription.toJSON()` 의 endpoint·keys). 형식은 DTO 가 검사한다. */
export interface PushSubscriptionInput {
  endpoint: string;
  /** 브라우저 공개키(base64url) */
  p256dh: string;
  /** 인증 비밀(base64url) */
  auth: string;
}

/** 주변 트럭 오픈 알림 영역(NOTIFICATION-2) */
export interface NearbyArea {
  latitude: number;
  longitude: number;
  /** 반경(m), 100~5000 */
  radiusM: number;
}
