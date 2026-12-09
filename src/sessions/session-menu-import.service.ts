import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { addDays } from '../common/time/kst.js';
import type { Menu } from '../menus/menu.model.js';
import { MenusRepository } from '../menus/menus.repository.js';
import { isSoldOutToday } from '../menus/menus.service.js';
import type { SessionMenu } from './session.model.js';
import { SessionOwnershipService } from './session-ownership.service.js';
import { SessionsRepository } from './sessions.repository.js';

/** MENU-5: 준비 중(`preparing`)이 아닌 세션에서 부르면 409 */
export const IMPORT_NOT_PREPARING_MESSAGE =
  '준비 중인 세션에만 어제 메뉴를 가져올 수 있습니다.';

/** 가져온(되살리거나 만든) 메뉴 한 줄 */
export interface ImportedMenuView {
  id: number;
  name: string;
  price: number;
  /** 오늘(KST) 품절인지. MENU-1 과 같은 규칙(`sold_out_date == 오늘`) */
  isSoldOut: boolean;
}

/** 어제 메뉴 가져오기 결과 (MENU-5) */
export interface ImportYesterdayView {
  /** 처리한 메뉴 수(같은 메뉴를 가리키는 스냅샷은 하나로 센다). `menus` 의 길이 */
  importedCount: number;
  /** 처리한 메뉴. 메뉴 id 오름차순 */
  menus: ImportedMenuView[];
}

/**
 * 같은 메뉴를 가리키는 스냅샷 묶음. `menuId` 가 같은 스냅샷은 한 묶음이고,
 * `menuId` 가 null(원본 삭제)인 스냅샷은 각자 한 묶음이다. 이름·가격은 묶음의 첫 스냅샷 값이다.
 */
interface SnapshotGroup {
  menuId: number | null;
  name: string;
  price: number;
  sessionMenuIds: number[];
}

/** 스냅샷(id 순)을 메뉴 단위로 묶는다. 묶음 순서는 첫 스냅샷의 순서다. */
export function groupSnapshots(snapshots: SessionMenu[]): SnapshotGroup[] {
  const groups: SnapshotGroup[] = [];
  const byMenuId = new Map<number, SnapshotGroup>();
  for (const snapshot of [...snapshots].sort((a, b) => a.id - b.id)) {
    const existing =
      snapshot.menuId === null ? undefined : byMenuId.get(snapshot.menuId);
    if (existing) {
      existing.sessionMenuIds.push(snapshot.id);
      continue;
    }
    const group: SnapshotGroup = {
      menuId: snapshot.menuId,
      name: snapshot.name,
      price: snapshot.price,
      sessionMenuIds: [snapshot.id],
    };
    groups.push(group);
    if (snapshot.menuId !== null) {
      byMenuId.set(snapshot.menuId, group);
    }
  }
  return groups;
}

/** 로그용 오류 설명 */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const EMPTY: ImportYesterdayView = { importedCount: 0, menus: [] };

/**
 * 어제 메뉴 가져오기 (MENU-5).
 * 어제 세션의 메뉴 스냅샷을 보고 트럭 메뉴를 판매 중으로 되살리거나(원본이 있으면),
 * 스냅샷 이름·가격으로 새로 만든다(원본이 지워졌으면).
 * 여러 쓰기는 DB 트랜잭션이 아니다. 대신 다시 불러도 같은 결과가 되도록(멱등) 만든다.
 */
@Injectable()
export class SessionMenuImportService {
  private readonly logger = new Logger(SessionMenuImportService.name);

  constructor(
    private readonly sessionOwnership: SessionOwnershipService,
    private readonly sessions: SessionsRepository,
    private readonly menus: MenusRepository,
  ) {}

  /**
   * 1. 세션 소유자 확인(없음 404, 남의 것 403). 세션이 `preparing` 이 아니면 409.
   * 2. 어제 = 같은 트럭의 `session_date` 하루 전 세션. 없거나 스냅샷이 비면 0건.
   * 3. 스냅샷을 메뉴 단위로 묶고(같은 `menu_id` 는 한 번만), 묶음마다
   *    - `menu_id` 가 그 트럭의 메뉴면: 판매 중이 아니면 `is_active = true` 로 되살린다.
   *      이름·가격·품절 날짜는 현재 메뉴 값을 그대로 둔다.
   *    - `menu_id` 가 null 이거나 그 트럭 메뉴에서 찾을 수 없으면: 스냅샷 이름·가격으로 새 메뉴를 만들고
   *      어제 스냅샷의 `menu_id` 를 새 메뉴로 잇는다. 다음 호출부터는 되살림 대상이라 또 만들지 않는다.
   * 4. 쓰기 중 오류면 원문은 로그로만 남기고 500. 이미 끝난 쓰기는 그대로 두며, 다시 부르면 이어서 끝난다.
   *    새 메뉴를 만든 뒤 잇기가 실패하거나 이은 행이 모자라면(그 사이 스냅샷이 지워짐 등) 만든 메뉴를 지워(보상)
   *    다음 호출에서 중복 생성되지 않게 한다. 보상 삭제까지 실패해도, 잇기가 실제로 반영됐으면 다음 호출은
   *    되살림이 되어 중복이 생기지 않는다. 잇기가 반영되지 않은 채 보상 삭제도 실패한 경우에만
   *    다음 호출에서 같은 이름·가격의 메뉴가 하나 더 생길 수 있다(로그로 남긴다).
   */
  async importYesterday(
    sessionId: number,
    ownerId: number,
    now: Date = new Date(),
  ): Promise<ImportYesterdayView> {
    const session = await this.sessionOwnership.assertOwnedSession(
      sessionId,
      ownerId,
    );
    if (session.status !== 'preparing') {
      throw new ConflictException(IMPORT_NOT_PREPARING_MESSAGE);
    }
    const foodTruckId = session.foodTruckId;
    const yesterday = await this.sessions.findByFoodTruckAndDate(
      foodTruckId,
      addDays(session.sessionDate, -1),
    );
    if (!yesterday) {
      return EMPTY;
    }
    const snapshots = await this.sessions.listSessionMenus(yesterday.id);
    if (snapshots.length === 0) {
      return EMPTY;
    }

    const groups = groupSnapshots(snapshots);
    const truckMenus = new Map(
      (await this.menus.findByFoodTruck(foodTruckId)).map((menu) => [
        menu.id,
        menu,
      ]),
    );
    const imported: Menu[] = [];
    const toRevive = new Map<number, SnapshotGroup>();
    const toCreate: SnapshotGroup[] = [];
    for (const group of groups) {
      const current =
        group.menuId === null ? undefined : truckMenus.get(group.menuId);
      if (!current) {
        toCreate.push(group);
      } else if (current.isActive) {
        imported.push(current);
      } else {
        toRevive.set(current.id, group);
      }
    }

    try {
      const revived = await this.menus.activateInFoodTruck(foodTruckId, [
        ...toRevive.keys(),
      ]);
      imported.push(...revived);
      const revivedIds = new Set(revived.map((menu) => menu.id));
      for (const [menuId, group] of toRevive) {
        if (!revivedIds.has(menuId)) {
          // 읽은 뒤 다른 요청이 메뉴를 지웠다. 지워진 메뉴처럼 스냅샷 값으로 새로 만든다.
          toCreate.push(group);
        }
      }
      for (const group of toCreate) {
        imported.push(
          await this.createAndLink(foodTruckId, yesterday.id, group),
        );
      }
    } catch (error) {
      this.logger.error(
        `session_menus.importYesterday: 어제 메뉴 가져오기 중 실패, 다시 부르면 이어서 처리됨 (sessionId=${sessionId}): ${describe(error)}`,
      );
      throw new InternalServerErrorException();
    }

    imported.sort((a, b) => a.id - b.id);
    return {
      importedCount: imported.length,
      menus: imported.map((menu) => ({
        id: menu.id,
        name: menu.name,
        price: menu.price,
        isSoldOut: isSoldOutToday(menu, now),
      })),
    };
  }

  /**
   * 스냅샷 이름·가격으로 메뉴를 만들고 어제 스냅샷을 그 메뉴로 잇는다.
   * 잇기가 실패하거나 이은 행 수가 묶음의 스냅샷 수보다 적으면(0 포함) 만든 메뉴를 지우고(보상) 오류를 던진다.
   */
  private async createAndLink(
    foodTruckId: number,
    yesterdaySessionId: number,
    group: SnapshotGroup,
  ): Promise<Menu> {
    const created = await this.menus.create({
      foodTruckId,
      name: group.name,
      price: group.price,
    });
    try {
      const linked = await this.sessions.linkSessionMenus(
        yesterdaySessionId,
        group.sessionMenuIds,
        created.id,
      );
      if (linked < group.sessionMenuIds.length) {
        throw new Error(
          `스냅샷 잇기 행 수 부족 (기대 ${group.sessionMenuIds.length}, 실제 ${linked})`,
        );
      }
    } catch (error) {
      await this.discard(foodTruckId, created.id);
      throw error;
    }
    return created;
  }

  /** 보상 삭제. 실패해도 던지지 않고 로그만 남긴다(호출자가 500 을 낸다). */
  private async discard(foodTruckId: number, menuId: number): Promise<void> {
    try {
      await this.menus.deleteInFoodTruck(foodTruckId, menuId);
    } catch (error) {
      this.logger.error(
        `session_menus.importYesterday: 스냅샷 잇기 실패 뒤 만든 메뉴 지우기 실패, 잇기가 실제로 반영되지 않았다면 다음 호출에서 중복 생성될 수 있음 (menuId=${menuId}): ${describe(error)}`,
      );
    }
  }
}
