import {
  sendNotification,
  type PushSubscription,
  type RequestOptions,
} from 'web-push';

/** 웹 푸시 발송기 주입 토큰. 기본은 `web-push`, 테스트는 가짜로 바꾼다(실제 푸시 서비스에 보내지 않는다). */
export const PUSH_SENDER = Symbol('PUSH_SENDER');

/**
 * 웹 푸시 한 건을 보낸다(`web-push` 의 `sendNotification` 과 같은 모양).
 * 푸시 서비스가 2xx 가 아니면 `WebPushError`(`statusCode`)로 거절한다. 잘못된 키 등은 동기 예외를 던질 수도 있다.
 */
export interface PushSender {
  send(
    subscription: PushSubscription,
    payload: string,
    options: RequestOptions,
  ): Promise<unknown>;
}

/** 기본 발송기: `web-push` 로 실제 푸시 서비스에 보낸다. */
export const webPushSender: PushSender = {
  send: (subscription, payload, options) =>
    sendNotification(subscription, payload, options),
};
