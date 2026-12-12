import type { SupabaseClient } from '@supabase/supabase-js';
import type { GeoPoint } from '../common/geo/distance.js';
import { todayKst } from '../common/time/kst.js';
import {
  buildSeedPlan,
  DEFAULT_SEED_DAYS,
  DEFAULT_SEED_ORIGIN,
  MAX_SEED_DAYS,
  MAX_SEED_ORIGIN_LATITUDE,
  MAX_SEED_ORIGIN_LONGITUDE,
  MIN_SEED_DAYS,
  SEED_PROVIDER_ID_LIKE,
  type PlannedTruck,
} from './seed-data.js';

/**
 * 시드 넣기·지우기 로직. Nest 앱을 띄우지 않고 supabase-js 클라이언트를 직접 쓴다(테스트는 가짜 클라이언트를 주입).
 * 삭제는 언제나 이번 실행에서 확인한 시드 트럭 id(`food_trucks.share_slug = seed-{키}`, 소유자 = `seed:` 사용자)나
 * `seed:` 사용자로만 범위를 좁힌다. 실제 사용자 데이터는 건드리지 않는다.
 */

/** 환경 변수·인자 오류. 메시지에 비밀 값(키)을 넣지 않는다. */
export class SeedConfigError extends Error {}
/** DB 오류 또는 시드 데이터 충돌 */
export class SeedRunError extends Error {}

export interface SeedEnv {
  supabaseUrl: string;
  /** `SUPABASE_URL` 의 호스트(포트 포함, 소문자). `SEED_TARGET_HOST` 와 같음을 확인했다. */
  targetHost: string;
  serviceRoleKey: string;
  origin: GeoPoint;
  days: number;
}

export type SeedCommand = 'seed' | 'clear';

const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

function isBlank(value: string | undefined): value is undefined {
  return value === undefined || value.trim() === '';
}

/** `NODE_ENV=production` 이면 거부한다(운영 DB 에는 넣지 않는다). */
export function assertNotProduction(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV?.trim() === 'production') {
    throw new SeedConfigError(
      'NODE_ENV=production 에서는 시드를 실행할 수 없습니다. 운영 DB 에는 시드를 넣지 않습니다.',
    );
  }
}

function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (isBlank(value)) {
    throw new SeedConfigError(`환경 변수 ${key} 가 설정되지 않았습니다.`);
  }
  return value.trim();
}

/**
 * 운영 프로젝트에 실수로 넣지 않기 위한 확인. `SEED_TARGET_HOST` 가 `SUPABASE_URL` 의 호스트(포트 포함)와
 * 대소문자를 무시하고 정확히 같아야 한다. 메시지에는 호스트 값을 넣지 않는다.
 */
export function assertTargetHost(
  env: NodeJS.ProcessEnv,
  supabaseHost: string,
): void {
  const target = env.SEED_TARGET_HOST;
  if (isBlank(target)) {
    throw new SeedConfigError(
      '환경 변수 SEED_TARGET_HOST 가 설정되지 않았습니다. 시드를 넣을 DB 가 맞는지 확인한 뒤 SUPABASE_URL 의 호스트를 그대로 적으세요.',
    );
  }
  if (target.trim().toLowerCase() !== supabaseHost.toLowerCase()) {
    throw new SeedConfigError(
      '환경 변수 SEED_TARGET_HOST 가 SUPABASE_URL 의 호스트와 다릅니다. 시드를 넣을 DB 가 맞는지 확인한 뒤 SUPABASE_URL 의 호스트를 그대로 적으세요.',
    );
  }
}

export function parseSupabaseUrl(env: NodeJS.ProcessEnv): {
  url: string;
  host: string;
} {
  const value = requireEnv(env, 'SUPABASE_URL');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SeedConfigError(
      '환경 변수 SUPABASE_URL 은 http·https URL 이어야 합니다.',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SeedConfigError(
      '환경 변수 SUPABASE_URL 은 http·https URL 이어야 합니다.',
    );
  }
  return { url: value, host: url.host };
}

function parseCoordinate(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  limit: number,
): number {
  const raw = env[key];
  if (isBlank(raw)) return fallback;
  const value = raw.trim();
  const parsed = Number(value);
  if (!DECIMAL_PATTERN.test(value) || Math.abs(parsed) > limit) {
    throw new SeedConfigError(
      `환경 변수 ${key} 는 -${limit}~${limit} 사이의 10진수여야 합니다.`,
    );
  }
  return parsed;
}

function parseDays(env: NodeJS.ProcessEnv): number {
  const raw = env.SEED_DAYS;
  if (isBlank(raw)) return DEFAULT_SEED_DAYS;
  const value = raw.trim();
  const parsed = Number(value);
  if (
    !POSITIVE_INTEGER_PATTERN.test(value) ||
    parsed < MIN_SEED_DAYS ||
    parsed > MAX_SEED_DAYS
  ) {
    throw new SeedConfigError(
      `환경 변수 SEED_DAYS 는 ${MIN_SEED_DAYS}~${MAX_SEED_DAYS} 사이의 정수여야 합니다.`,
    );
  }
  return parsed;
}

/**
 * 시드에 필요한 환경 변수만 검증한다(서버 전체 env 검증은 하지 않는다 — VAPID 등이 없어도 실행).
 * `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SEED_TARGET_HOST` 필수, `SEED_LAT`·`SEED_LNG`·`SEED_DAYS` 선택.
 */
export function parseSeedEnv(env: NodeJS.ProcessEnv): SeedEnv {
  const supabase = parseSupabaseUrl(env);
  const serviceRoleKey = requireEnv(env, 'SUPABASE_SERVICE_ROLE_KEY');
  assertTargetHost(env, supabase.host);
  return {
    supabaseUrl: supabase.url,
    targetHost: supabase.host,
    serviceRoleKey,
    origin: {
      latitude: parseCoordinate(
        env,
        'SEED_LAT',
        DEFAULT_SEED_ORIGIN.latitude,
        MAX_SEED_ORIGIN_LATITUDE,
      ),
      longitude: parseCoordinate(
        env,
        'SEED_LNG',
        DEFAULT_SEED_ORIGIN.longitude,
        MAX_SEED_ORIGIN_LONGITUDE,
      ),
    },
    days: parseDays(env),
  };
}

/** 인자 없음(또는 `seed`)이면 넣기, `clear` 면 지우기. 그 밖은 오류. */
export function parseSeedCommand(argv: readonly string[]): SeedCommand {
  if (argv.length === 0) return 'seed';
  if (argv.length === 1 && (argv[0] === 'seed' || argv[0] === 'clear')) {
    return argv[0];
  }
  throw new SeedConfigError(
    '사용법: node dist/seed.js [seed|clear] (인자를 생략하면 seed)',
  );
}

export interface SeedSummary {
  users: number;
  foodTrucks: number;
  menus: number;
  locations: number;
  sessions: number;
  sessionMenus: number;
}

interface DbError {
  message: string;
  code?: string;
}

interface IdRow {
  id: number;
}

const USERS = 'users';
const FOOD_TRUCKS = 'food_trucks';
const MENUS = 'menus';
const LOCATIONS = 'locations';
const STORE_SESSIONS = 'store_sessions';
const SESSION_MENUS = 'session_menus';

/** users 의 (provider, provider_id) unique 제약 */
export const USERS_ON_CONFLICT = 'provider,provider_id';
/** food_trucks 의 share_slug unique 제약 */
export const FOOD_TRUCKS_ON_CONFLICT = 'share_slug';

export class SeedRunner {
  constructor(private readonly client: SupabaseClient) {}

  /** 시드를 넣는다(멱등). 시드 트럭의 메뉴·장소·세션은 지우고 다시 넣는다. */
  async seed(plan: readonly PlannedTruck[]): Promise<SeedSummary> {
    const ownerIds = await this.upsertUsers(plan);
    const truckIds = await this.upsertFoodTrucks(plan, ownerIds);
    const seedTruckIds = [...truckIds.values()];

    // 세션을 먼저 지운다(session_menus 는 cascade). 장소·메뉴를 지울 때 세션 참조가 set null 로 바뀌는 일을 줄인다.
    await this.deleteByFoodTruck(STORE_SESSIONS, seedTruckIds);
    await this.deleteByFoodTruck(LOCATIONS, seedTruckIds);
    await this.deleteByFoodTruck(MENUS, seedTruckIds);

    const menuIds = await this.insertMenus(plan, truckIds);
    const locationIds = await this.insertLocations(plan, truckIds);
    const sessions = await this.insertSessions(plan, truckIds, locationIds);
    const sessionMenus = await this.insertSessionMenus(plan, sessions, menuIds);

    return {
      users: ownerIds.size,
      foodTrucks: truckIds.size,
      menus: menuIds.size,
      locations: locationIds.size,
      sessions: sessions.size,
      sessionMenus,
    };
  }

  /** `provider_id` 가 `seed:` 로 시작하는 사용자만 지운다. 트럭·장소·메뉴·세션은 FK cascade 로 함께 지워진다. */
  async clear(): Promise<number> {
    const { data, error } = await this.client
      .from(USERS)
      .delete()
      .like('provider_id', SEED_PROVIDER_ID_LIKE)
      .select('id');
    this.check('users 삭제', error);
    return (data as IdRow[] | null)?.length ?? 0;
  }

  private async upsertUsers(
    plan: readonly PlannedTruck[],
  ): Promise<Map<string, number>> {
    const { data, error } = await this.client
      .from(USERS)
      .upsert(
        plan.map(({ user }) => ({
          provider: user.provider,
          provider_id: user.providerId,
          nickname: user.nickname,
        })),
        { onConflict: USERS_ON_CONFLICT },
      )
      .select('id, provider_id');
    this.check('users upsert', error);
    const rows = (data ?? []) as { id: number; provider_id: string }[];
    const byProviderId = new Map(rows.map((row) => [row.provider_id, row.id]));
    const ownerIds = new Map<string, number>();
    for (const truck of plan) {
      const id = byProviderId.get(truck.user.providerId);
      if (id === undefined) {
        throw new SeedRunError(
          `시드 사용자 ${truck.user.providerId} 를 만들지 못했습니다.`,
        );
      }
      ownerIds.set(truck.key, id);
    }
    return ownerIds;
  }

  /**
   * `share_slug` 로 트럭을 upsert 한다. 같은 슬러그의 트럭이 이미 있는데 소유자가 그 시드 사용자가 아니면
   * 아무것도 바꾸지 않고 멈춘다(시드가 아닌 트럭을 덮지 않는다).
   */
  private async upsertFoodTrucks(
    plan: readonly PlannedTruck[],
    ownerIds: Map<string, number>,
  ): Promise<Map<string, number>> {
    const slugs = plan.map(({ truck }) => truck.shareSlug);
    const existing = await this.client
      .from(FOOD_TRUCKS)
      .select('id, owner_id, share_slug')
      .in('share_slug', slugs);
    this.check('food_trucks 조회', existing.error);
    const existingRows = (existing.data ?? []) as {
      id: number;
      owner_id: number;
      share_slug: string;
    }[];
    for (const row of existingRows) {
      const truck = plan.find(
        (item) => item.truck.shareSlug === row.share_slug,
      );
      if (truck && ownerIds.get(truck.key) !== row.owner_id) {
        throw new SeedRunError(
          `슬러그 ${row.share_slug} 트럭의 소유자가 시드 사용자가 아닙니다. 시드를 중단합니다.`,
        );
      }
    }

    const { data, error } = await this.client
      .from(FOOD_TRUCKS)
      .upsert(
        plan.map(({ key, truck }) => ({
          owner_id: ownerIds.get(key),
          name: truck.name,
          description: truck.description,
          share_slug: truck.shareSlug,
        })),
        { onConflict: FOOD_TRUCKS_ON_CONFLICT },
      )
      .select('id, owner_id, share_slug');
    this.check('food_trucks upsert', error);
    const rows = (data ?? []) as {
      id: number;
      owner_id: number;
      share_slug: string;
    }[];
    const truckIds = new Map<string, number>();
    for (const truck of plan) {
      const row = rows.find(
        (item) => item.share_slug === truck.truck.shareSlug,
      );
      if (!row || row.owner_id !== ownerIds.get(truck.key)) {
        throw new SeedRunError(
          `시드 트럭 ${truck.truck.shareSlug} 를 만들지 못했습니다.`,
        );
      }
      truckIds.set(truck.key, row.id);
    }
    return truckIds;
  }

  private async deleteByFoodTruck(
    table: string,
    seedTruckIds: number[],
  ): Promise<void> {
    if (seedTruckIds.length === 0) return;
    const { error } = await this.client
      .from(table)
      .delete()
      .in('food_truck_id', seedTruckIds);
    this.check(`${table} 삭제`, error);
  }

  /** 키 `${트럭 키}\u0000${메뉴 이름}` → 메뉴 id */
  private async insertMenus(
    plan: readonly PlannedTruck[],
    truckIds: Map<string, number>,
  ): Promise<Map<string, number>> {
    const rows = plan.flatMap(({ key, menus }) =>
      menus.map((menu) => ({
        food_truck_id: truckIds.get(key),
        name: menu.name,
        price: menu.price,
        sold_out_date: menu.soldOutDate,
        is_active: menu.isActive,
      })),
    );
    return this.insertNamed(MENUS, rows, plan, truckIds);
  }

  /** 키 `${트럭 키}\u0000${장소 이름}` → 장소 id */
  private async insertLocations(
    plan: readonly PlannedTruck[],
    truckIds: Map<string, number>,
  ): Promise<Map<string, number>> {
    const rows = plan.flatMap(({ key, locations }) =>
      locations.map((location) => ({
        food_truck_id: truckIds.get(key),
        name: location.name,
        address: location.address,
        latitude: location.latitude,
        longitude: location.longitude,
      })),
    );
    return this.insertNamed(LOCATIONS, rows, plan, truckIds);
  }

  private async insertNamed(
    table: string,
    rows: { food_truck_id: number | undefined; name: string }[],
    plan: readonly PlannedTruck[],
    truckIds: Map<string, number>,
  ): Promise<Map<string, number>> {
    const ids = new Map<string, number>();
    if (rows.length === 0) return ids;
    const { data, error } = await this.client
      .from(table)
      .insert(rows)
      .select('id, food_truck_id, name');
    this.check(`${table} insert`, error);
    const keyByTruckId = new Map(
      plan.map(({ key }) => [truckIds.get(key), key]),
    );
    for (const row of (data ?? []) as {
      id: number;
      food_truck_id: number;
      name: string;
    }[]) {
      ids.set(
        `${keyByTruckId.get(row.food_truck_id)}\u0000${row.name}`,
        row.id,
      );
    }
    if (ids.size !== rows.length) {
      throw new SeedRunError(`${table} 를 모두 넣지 못했습니다.`);
    }
    return ids;
  }

  /** 키 `${트럭 키}\u0000${세션 날짜}` → 세션 id */
  private async insertSessions(
    plan: readonly PlannedTruck[],
    truckIds: Map<string, number>,
    locationIds: Map<string, number>,
  ): Promise<Map<string, number>> {
    const rows = plan.flatMap(({ key, sessions }) =>
      sessions.map((session) => ({
        food_truck_id: truckIds.get(key),
        session_date: session.sessionDate,
        status: session.status,
        location_id:
          locationIds.get(`${key}\u0000${session.locationName}`) ?? null,
        location_label: session.locationLabel,
        latitude: session.latitude,
        longitude: session.longitude,
        open_time: session.openTime,
        close_time: session.closeTime,
        opened_at: session.openedAt,
        closed_at: session.closedAt,
      })),
    );
    const ids = new Map<string, number>();
    if (rows.length === 0) return ids;
    const { data, error } = await this.client
      .from(STORE_SESSIONS)
      .insert(rows)
      .select('id, food_truck_id, session_date');
    this.check('store_sessions insert', error);
    const keyByTruckId = new Map(
      plan.map(({ key }) => [truckIds.get(key), key]),
    );
    for (const row of (data ?? []) as {
      id: number;
      food_truck_id: number;
      session_date: string;
    }[]) {
      ids.set(
        `${keyByTruckId.get(row.food_truck_id)}\u0000${row.session_date}`,
        row.id,
      );
    }
    if (ids.size !== rows.length) {
      throw new SeedRunError('store_sessions 를 모두 넣지 못했습니다.');
    }
    return ids;
  }

  private async insertSessionMenus(
    plan: readonly PlannedTruck[],
    sessionIds: Map<string, number>,
    menuIds: Map<string, number>,
  ): Promise<number> {
    const rows = plan.flatMap(({ key, sessions, menus }) =>
      sessions.flatMap((session) =>
        session.snapshotMenuNames.map((name) => {
          const menu = menus.find((item) => item.name === name);
          if (!menu) {
            throw new SeedRunError(
              `시드 트럭 ${key} 에 메뉴 ${name} 가 없습니다.`,
            );
          }
          return {
            session_id: sessionIds.get(`${key}\u0000${session.sessionDate}`),
            menu_id: menuIds.get(`${key}\u0000${name}`) ?? null,
            name: menu.name,
            price: menu.price,
          };
        }),
      ),
    );
    if (rows.length === 0) return 0;
    const { error } = await this.client.from(SESSION_MENUS).insert(rows);
    this.check('session_menus insert', error);
    return rows.length;
  }

  private check(step: string, error: DbError | null): void {
    if (error) {
      const code = error.code ? ` (${error.code})` : '';
      throw new SeedRunError(`${step} 실패${code}: ${error.message}`);
    }
  }
}

export interface SeedCommandDeps {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  /** Supabase 클라이언트를 만든다. 환경 변수·인자 검증을 모두 통과한 뒤에만 부른다. */
  createClient: (url: string, serviceRoleKey: string) => SupabaseClient;
  now?: () => Date;
  log?: (message: string) => void;
  error?: (message: string) => void;
}

/**
 * `npm run seed`·`npm run seed:clear` 진입점의 본체. 성공하면 0, 실패하면 1 을 돌려준다(던지지 않는다).
 * production 거부·인자·환경 변수 검증이 끝나기 전에는 클라이언트를 만들지 않는다(DB 접속 없음).
 */
export async function runSeedCommand(deps: SeedCommandDeps): Promise<number> {
  const log = deps.log ?? ((message: string) => console.log(message));
  const error = deps.error ?? ((message: string) => console.error(message));
  try {
    assertNotProduction(deps.env);
    const command = parseSeedCommand(deps.argv);
    const env = parseSeedEnv(deps.env);
    log(`[seed] 대상: ${env.targetHost}`);
    const runner = new SeedRunner(
      deps.createClient(env.supabaseUrl, env.serviceRoleKey),
    );

    if (command === 'clear') {
      const deleted = await runner.clear();
      log(`[seed] seed: 사용자 ${deleted}명과 딸린 데이터를 지웠습니다.`);
      return 0;
    }

    const today = todayKst(deps.now?.() ?? new Date());
    const plan = buildSeedPlan({ origin: env.origin, today, days: env.days });
    const summary = await runner.seed(plan);
    log(
      `[seed] 기준 ${env.origin.latitude},${env.origin.longitude} / 오늘(KST) ${today} 부터 ${env.days}일: ` +
        `사용자 ${summary.users} · 트럭 ${summary.foodTrucks} · 메뉴 ${summary.menus} · 장소 ${summary.locations} · ` +
        `세션 ${summary.sessions} · 세션 메뉴 ${summary.sessionMenus}`,
    );
    return 0;
  } catch (caught) {
    const message =
      caught instanceof SeedConfigError || caught instanceof SeedRunError
        ? caught.message
        : `예기치 못한 오류: ${caught instanceof Error ? caught.message : String(caught)}`;
    error(`[seed] ${message}`);
    return 1;
  }
}
