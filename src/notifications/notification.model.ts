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

/** 발송 대상 브라우저 구독(`push_subscriptions` 행). 만료(404·410) 때 `id` 로 지운다. */
export interface PushTarget extends PushSubscriptionInput {
  id: number;
}

/** 주변 구독 후보(경계 상자 안). 반경 거리는 호출자가 다시 거른다. */
export interface NearbyTarget {
  target: PushTarget;
  latitude: number;
  longitude: number;
  /** 반경(m), 100~5000 */
  radiusM: number;
}

/** 트럭 오픈 알림 입력(STORE-SESSION-2 성공 직후) */
export interface TruckOpenedNotice {
  foodTruckId: number;
  foodTruckName: string;
  sessionId: number;
  /** 세션 좌표 */
  latitude: number;
  longitude: number;
  locationLabel: string | null;
  /** 손님 공유 페이지 주소 */
  shareUrl: string;
}
