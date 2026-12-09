// push_deliveries 테이블과 claim_push_deliveries 테스트: 오픈 알림 발송 큐.
// 시각 경계(next_attempt_at·locked_until 과 now())를 정확히 보려고, 행 넣기와 함수 호출을 한 트랜잭션에서 한다
// (트랜잭션 안에서는 now() 가 같은 값이다).
// PGlite 는 단일 연결이라 두 서버가 동시에 claim 하는 경쟁(`for update skip locked`)은 재현하지 못한다.
// 대신 커밋된 잠금(locked_until 이 미래)인 행을 다시 잡지 않는지로 같은 결과를 확인한다.
import type { PGliteInterface, Transaction } from '@electric-sql/pglite';
import {
  asRole,
  insertTruck,
  one,
  rows,
  useMigratedDb,
} from './pglite-harness.js';

type Db = PGliteInterface | Transaction;

interface ClaimedRow {
  id: number;
  push_subscription_id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  payload: unknown;
  attempts: number;
  created_at: Date;
  remaining_ttl_seconds: number;
}

interface DeliveryRow {
  id: number;
  attempts: number;
  locked_until: Date | null;
  lease_seconds: number | null;
}

const PAYLOAD = {
  type: 'truck_opened',
  food_truck_id: 1,
  title: '타코야끼 달인 오픈',
  body: '',
  url: 'https://front.example.com/t/a1b2c3d4e5',
};

async function insertPush(db: Db, key: string): Promise<number> {
  const row = await one<{ id: number }>(
    db as PGliteInterface,
    `insert into push_subscriptions (endpoint, p256dh, auth)
     values ($1, $2, $3) returning id`,
    [
      `https://fcm.googleapis.com/fcm/send/${key}`,
      `p256dh-${key}`,
      `auth-${key}`,
    ],
  );
  return row.id;
}

/** 발송 행을 넣는다. 시각은 SQL 식(기본: 지금 보낼 수 있고 아무도 잡지 않음). */
async function insertDelivery(
  db: Db,
  pushId: number,
  options: {
    nextAttemptAt?: string;
    lockedUntil?: string;
    attempts?: number;
  } = {},
): Promise<number> {
  const row = await one<{ id: number }>(
    db as PGliteInterface,
    `insert into push_deliveries (push_subscription_id, payload, attempts, next_attempt_at, locked_until)
     values ($1, $2, $3, ${options.nextAttemptAt ?? 'now()'}, ${options.lockedUntil ?? 'null'})
     returning id`,
    [pushId, JSON.stringify(PAYLOAD), options.attempts ?? 0],
  );
  return row.id;
}

async function claim(
  db: Db,
  limit: number | null = 50,
  leaseSeconds: number | null = 60,
): Promise<ClaimedRow[]> {
  return rows<ClaimedRow>(
    db as PGliteInterface,
    'select * from claim_push_deliveries($1, $2)',
    [limit, leaseSeconds],
  );
}

const claimedIds = (claimed: ClaimedRow[]) => claimed.map((row) => row.id);

/** 행 상태. lease_seconds 는 locked_until - now() (초, 트랜잭션 안에서 정확하다) */
async function deliveries(db: Db): Promise<DeliveryRow[]> {
  return rows<DeliveryRow>(
    db as PGliteInterface,
    `select id, attempts, locked_until,
            extract(epoch from locked_until - now())::integer as lease_seconds
       from push_deliveries order by id`,
  );
}

const db = useMigratedDb();

describe('push_deliveries 테이블', () => {
  it('기본값: attempts 0, next_attempt_at·created_at 지금, locked_until 없음', async () => {
    const row = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      await tx.query(
        `insert into push_deliveries (push_subscription_id, payload) values ($1, $2)`,
        [pushId, JSON.stringify(PAYLOAD)],
      );
      return one<{
        attempts: number;
        next_is_now: boolean;
        created_is_now: boolean;
        locked_until: Date | null;
        payload: unknown;
      }>(
        tx as unknown as PGliteInterface,
        `select attempts, next_attempt_at = now() as next_is_now,
                created_at = now() as created_is_now, locked_until, payload
           from push_deliveries`,
      );
    });

    expect(row).toEqual({
      attempts: 0,
      next_is_now: true,
      created_is_now: true,
      locked_until: null,
      payload: PAYLOAD,
    });
  });

  it('attempts 는 음수일 수 없고 payload·push_subscription_id 는 필수다', async () => {
    const pushId = await insertPush(db(), 'a');

    await expect(
      insertDelivery(db(), pushId, { attempts: -1 }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      db().query(
        `insert into push_deliveries (push_subscription_id, payload) values ($1, null)`,
        [pushId],
      ),
    ).rejects.toMatchObject({ code: '23502' });
    await expect(
      db().query(
        `insert into push_deliveries (push_subscription_id, payload) values (null, '{}')`,
      ),
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('없는 브라우저 구독을 가리킬 수 없다(FK)', async () => {
    await expect(insertDelivery(db(), 999)).rejects.toMatchObject({
      code: '23503',
    });
  });

  it('브라우저 구독을 지우면 그 구독의 발송 행도 함께 지워진다(cascade)', async () => {
    const gone = await insertPush(db(), 'gone');
    const alive = await insertPush(db(), 'alive');
    await insertDelivery(db(), gone);
    await insertDelivery(db(), gone);
    const kept = await insertDelivery(db(), alive);

    await db().query('delete from push_subscriptions where id = $1', [gone]);

    expect(
      await rows(db(), 'select id from push_deliveries order by id'),
    ).toEqual([{ id: kept }]);
  });

  it('트럭을 지워도(구독은 남음) 발송 행은 그대로다', async () => {
    const { truckId } = await insertTruck(db(), 'a');
    const pushId = await insertPush(db(), 'a');
    await db().query(
      `insert into truck_open_subscriptions (push_subscription_id, food_truck_id) values ($1, $2)`,
      [pushId, truckId],
    );
    const deliveryId = await insertDelivery(db(), pushId);

    await db().query('delete from food_trucks where id = $1', [truckId]);

    expect(await rows(db(), 'select id from push_deliveries')).toEqual([
      { id: deliveryId },
    ]);
  });
});

describe('claim_push_deliveries', () => {
  it('보낼 행을 잡아 임대(locked_until = now() + lease)하고 attempts 를 1 올려 구독 정보와 함께 돌려준다', async () => {
    const result = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      const deliveryId = await insertDelivery(tx, pushId, { attempts: 1 });
      const claimed = await claim(tx, 50, 60);
      return { pushId, deliveryId, claimed, after: await deliveries(tx) };
    });

    expect(result.claimed).toEqual([
      {
        id: result.deliveryId,
        push_subscription_id: result.pushId,
        endpoint: 'https://fcm.googleapis.com/fcm/send/a',
        p256dh: 'p256dh-a',
        auth: 'auth-a',
        payload: PAYLOAD,
        attempts: 2,
        created_at: expect.any(Date),
        // 방금 만든 행(트랜잭션 안이라 created_at = now())
        remaining_ttl_seconds: 3600,
      },
    ]);
    expect(result.after).toEqual([
      {
        id: result.deliveryId,
        attempts: 2,
        locked_until: expect.any(Date),
        lease_seconds: 60,
      },
    ]);
  });

  it('remaining_ttl_seconds 는 DB 시각 기준 만든 뒤 1시간까지 남은 초(내림, 0~3600)다', async () => {
    const claimed = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      const createdAt = [
        `now() - interval '10 minutes'`,
        `now() - interval '500 milliseconds'`,
        `now() - interval '1 hour' + interval '1 second'`,
        `now() - interval '1 hour'`,
        `now() - interval '2 hours'`,
        // DB 밖에서 미래 시각이 들어와도 1시간을 넘지 않는다.
        `now() + interval '10 minutes'`,
      ];
      for (const at of createdAt) {
        await tx.query(
          `insert into push_deliveries (push_subscription_id, payload, created_at)
           values ($1, '{}', ${at})`,
          [pushId],
        );
      }
      return claim(tx);
    });

    expect(claimed.map((row) => row.remaining_ttl_seconds)).toEqual([
      3000, 3599, 1, 0, 0, 3600,
    ]);
  });

  it('next_attempt_at 이 지금이거나 지난 행만 잡는다(미래면 남긴다)', async () => {
    const result = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      const past = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() - interval '1 second'`,
      });
      const now = await insertDelivery(tx, pushId, { nextAttemptAt: 'now()' });
      const future = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() + interval '1 microsecond'`,
      });
      return { past, now, future, claimed: await claim(tx) };
    });

    expect(claimedIds(result.claimed)).toEqual([result.past, result.now]);
    const future = (await deliveries(db())).find(
      (row) => row.id === result.future,
    );
    expect(future).toMatchObject({ attempts: 0, locked_until: null });
  });

  it('잡혀 있는 행(locked_until 이 지금이거나 미래)은 다시 잡지 않고, 임대가 지난 행은 다시 잡는다', async () => {
    const result = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      const locked = await insertDelivery(tx, pushId, {
        lockedUntil: `now() + interval '30 seconds'`,
        attempts: 1,
      });
      const lockedUntilNow = await insertDelivery(tx, pushId, {
        lockedUntil: 'now()',
        attempts: 1,
      });
      const leaseExpired = await insertDelivery(tx, pushId, {
        lockedUntil: `now() - interval '1 microsecond'`,
        attempts: 1,
      });
      return {
        locked,
        lockedUntilNow,
        leaseExpired,
        claimed: await claim(tx),
      };
    });

    expect(claimedIds(result.claimed)).toEqual([result.leaseExpired]);
    // 임대가 지나 다시 잡은 행도 시도 횟수를 센다(이전 작업자가 끝내지 못한 시도).
    expect(result.claimed[0].attempts).toBe(2);
  });

  it('한 번 잡은 행은 임대 시간 동안 다시 잡히지 않는다(다른 서버의 claim 도 건너뛴다)', async () => {
    const pushId = await insertPush(db(), 'a');
    const deliveryId = await insertDelivery(db(), pushId);

    expect(claimedIds(await claim(db()))).toEqual([deliveryId]);
    expect(await claim(db())).toEqual([]);
    expect(await claim(db())).toEqual([]);

    // 임대가 끝나면(서버가 죽어 결과를 쓰지 못한 경우) 다시 잡는다.
    await db().query(
      `update push_deliveries set locked_until = now() - interval '1 second'`,
    );
    const again = await claim(db());
    expect(claimedIds(again)).toEqual([deliveryId]);
    expect(again[0].attempts).toBe(2);
  });

  it('다시 시도하도록 미룬 행(locked_until = null, next_attempt_at 미래)은 그 시각이 되어야 잡힌다', async () => {
    const pushId = await insertPush(db(), 'a');
    const deliveryId = await insertDelivery(db(), pushId);
    await claim(db());
    await db().query(
      `update push_deliveries
          set locked_until = null, next_attempt_at = now() + interval '30 seconds'`,
    );

    expect(await claim(db())).toEqual([]);

    await db().query(
      `update push_deliveries set next_attempt_at = now() - interval '1 second'`,
    );
    const again = await claim(db());
    expect(claimedIds(again)).toEqual([deliveryId]);
    expect(again[0].attempts).toBe(2);
  });

  it('p_limit 개까지만 잡고, 보낼 때가 이른 순(같으면 먼저 넣은 순)으로 잡는다', async () => {
    const result = await db().transaction(async (tx) => {
      const pushId = await insertPush(tx, 'a');
      const later = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() - interval '1 minute'`,
      });
      const earliest = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() - interval '3 minutes'`,
      });
      const sameA = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() - interval '2 minutes'`,
      });
      const sameB = await insertDelivery(tx, pushId, {
        nextAttemptAt: `now() - interval '2 minutes'`,
      });
      const first = await claim(tx, 3);
      const second = await claim(tx, 3);
      return { later, earliest, sameA, sameB, first, second };
    });

    expect(claimedIds(result.first)).toEqual([
      result.earliest,
      result.sameA,
      result.sameB,
    ]);
    expect(claimedIds(result.second)).toEqual([result.later]);
  });

  it('보낼 행이 없으면 빈 결과다', async () => {
    expect(await claim(db())).toEqual([]);
  });

  it.each([
    [0, 60, 'INVALID_CLAIM_LIMIT'],
    [1001, 60, 'INVALID_CLAIM_LIMIT'],
    [null, 60, 'INVALID_CLAIM_LIMIT'],
    [50, 0, 'INVALID_LEASE_SECONDS'],
    [50, 3601, 'INVALID_LEASE_SECONDS'],
    [50, null, 'INVALID_LEASE_SECONDS'],
  ])(
    'p_limit=%s, p_lease_seconds=%s 면 %s 로 거절하고 아무것도 잡지 않는다',
    async (limit, lease, token) => {
      const pushId = await insertPush(db(), 'a');
      await insertDelivery(db(), pushId);

      await expect(claim(db(), limit, lease)).rejects.toMatchObject({
        code: 'P0001',
        message: token,
      });
      expect(await deliveries(db())).toEqual([
        expect.objectContaining({ attempts: 0, locked_until: null }),
      ]);
    },
  );

  it('경계값(p_limit 1·1000, p_lease_seconds 1·3600)은 받는다', async () => {
    const pushId = await insertPush(db(), 'a');
    await insertDelivery(db(), pushId);

    await expect(claim(db(), 1000, 3600)).resolves.toHaveLength(1);
    await db().query('update push_deliveries set locked_until = null');
    await expect(claim(db(), 1, 1)).resolves.toHaveLength(1);
  });

  it.each(['anon', 'authenticated'] as const)(
    '%s 역할은 실행할 수 없고 아무것도 잡지 않는다',
    async (role) => {
      const pushId = await insertPush(db(), 'a');
      await insertDelivery(db(), pushId);

      await expect(asRole(db(), role, () => claim(db()))).rejects.toMatchObject(
        {
          code: '42501',
          message: 'permission denied for function claim_push_deliveries',
        },
      );
      expect(await deliveries(db())).toEqual([
        expect.objectContaining({ attempts: 0, locked_until: null }),
      ]);
    },
  );

  it.each(['anon', 'authenticated'] as const)(
    '%s 역할은 테이블을 읽을 수도 쓸 수도 없다(RLS)',
    async (role) => {
      const pushId = await insertPush(db(), 'a');
      await insertDelivery(db(), pushId);

      await asRole(db(), role, async () => {
        expect(await rows(db(), 'select * from push_deliveries')).toEqual([]);
        await expect(
          db().query(
            `insert into push_deliveries (push_subscription_id, payload) values ($1, '{}')`,
            [pushId],
          ),
        ).rejects.toMatchObject({
          code: '42501',
          message: expect.stringContaining('row-level security'),
        });
      });
    },
  );

  it('service_role 은 실행할 수 있다(RLS 를 우회해 잡는다)', async () => {
    const pushId = await insertPush(db(), 'a');
    const deliveryId = await insertDelivery(db(), pushId);

    const claimed = await asRole(db(), 'service_role', () => claim(db()));

    expect(claimedIds(claimed)).toEqual([deliveryId]);
  });
});
