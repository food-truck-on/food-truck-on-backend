import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Menu } from '../menus/menu.model.js';
import { isSoldOutToday } from '../menus/menus.service.js';
import {
  SESSION_NOT_FOUND_MESSAGE,
  SessionOwnershipService,
} from './session-ownership.service.js';
import {
  MenuImportRejectedError,
  type MenuImportRejection,
  SessionsRepository,
} from './sessions.repository.js';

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

/** 가져오기 DB 함수의 거절 토큰 → 사전 검사와 같은 HTTP 오류(같은 메시지) */
function toImportHttpError(
  reason: MenuImportRejection,
): NotFoundException | ConflictException {
  switch (reason) {
    case 'SESSION_NOT_FOUND':
      return new NotFoundException(SESSION_NOT_FOUND_MESSAGE);
    case 'IMPORT_NOT_PREPARING':
      return new ConflictException(IMPORT_NOT_PREPARING_MESSAGE);
  }
}

/**
 * 어제 메뉴 가져오기 (MENU-5).
 * 어제 세션의 메뉴 스냅샷을 보고 트럭 메뉴를 판매 중으로 되살리거나(원본이 있으면),
 * 스냅샷 이름·가격으로 새로 만든다(원본이 지워졌으면).
 * 모든 쓰기는 DB 함수(`import_yesterday_menus`) 하나, 곧 트랜잭션 하나로 처리한다. 다시 불러도 같은 결과다(멱등).
 */
@Injectable()
export class SessionMenuImportService {
  constructor(
    private readonly sessionOwnership: SessionOwnershipService,
    private readonly sessions: SessionsRepository,
  ) {}

  /**
   * 1. 세션 소유자 확인(없음 404, 남의 것 403). 세션이 `preparing` 이 아니면 409.
   * 2. DB 함수를 한 번 부른다. 함수는 세션 행을 잠그고(같은 세션의 오픈·가져오기 직렬화)
   *    - 어제 = 같은 트럭의 `session_date` 하루 전 세션. 없거나 스냅샷이 비면 0건.
   *    - 스냅샷을 메뉴 단위로 묶고(같은 `menu_id` 는 한 번만, `menu_id` 가 null 이면 스냅샷마다 하나), 묶음마다
   *      그 트럭의 메뉴면 판매 중으로 되살리고(이름·가격·품절 날짜는 그대로),
   *      `menu_id` 가 null 이거나 그 트럭 메뉴에서 찾을 수 없으면 스냅샷 이름·가격으로 새 메뉴를 만들어
   *      어제 스냅샷의 `menu_id` 를 새 메뉴로 잇는다(다음 호출부터는 되살림 대상).
   *    - 처리한 메뉴를 id 오름차순으로 돌려준다.
   * 3. 확인 뒤 다른 요청이 세션을 오픈한 경쟁은 함수가 거절하고, 사전 검사와 같은 409 로 바꾼다.
   *    DB 오류는 전부 되돌아가고 500(원문은 저장소가 로그로만 남긴다).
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
    let imported: Menu[];
    try {
      imported = await this.sessions.importYesterdayMenus(sessionId);
    } catch (error) {
      if (error instanceof MenuImportRejectedError) {
        throw toImportHttpError(error.reason);
      }
      throw error;
    }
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
}
