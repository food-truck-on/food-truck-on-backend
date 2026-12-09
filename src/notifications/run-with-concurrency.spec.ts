import { runWithConcurrency } from './run-with-concurrency.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('runWithConcurrency', () => {
  it('모든 항목을 한 번씩 처리하고 동시에 limit 개를 넘지 않는다', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const seen: number[] = [];

    await runWithConcurrency(
      Array.from({ length: 23 }, (_, i) => i),
      4,
      async (item) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await tick();
        seen.push(item);
        inFlight -= 1;
      },
    );

    expect([...seen].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 23 }, (_, i) => i),
    );
    expect(maxInFlight).toBe(4);
  });

  it('항목이 limit 보다 적으면 그만큼만 동시에 돌리고, 비어 있으면 바로 끝난다', async () => {
    const worker = vi.fn(async () => {
      await tick();
    });

    await runWithConcurrency([1, 2], 10, worker);
    await runWithConcurrency([], 10, worker);

    expect(worker).toHaveBeenCalledTimes(2);
  });

  it('작업자 하나가 거절하면 전체가 그 오류로 거절하고, 다른 작업자는 남은 항목을 계속 처리한다', async () => {
    const seen: number[] = [];
    const failure = new Error('boom');

    await expect(
      runWithConcurrency([0, 1, 2, 3, 4, 5], 2, async (item) => {
        await tick();
        if (item === 0) throw failure;
        seen.push(item);
      }),
    ).rejects.toBe(failure);

    await vi.waitFor(() => {
      expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    });
  });
});
