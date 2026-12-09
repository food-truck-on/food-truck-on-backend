/**
 * `items` 를 `worker` 로 처리하되 동시에 최대 `limit` 개만 실행한다. 모두 끝나면 resolve 한다.
 * `worker` 는 스스로 예외를 처리해야 한다: 하나가 거절하면 그 작업자는 멈추고 전체가 그 오류로 거절한다
 * (다른 작업자는 남은 항목을 계속 처리한다).
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Math.max(1, Math.min(limit, items.length));
  const runLane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await worker(item);
    }
  };
  await Promise.all(Array.from({ length: lanes }, runLane));
}
