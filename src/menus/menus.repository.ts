import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { CreateMenuInput, Menu, MenuPatch } from './menu.model.js';

const TABLE = 'menus';

/** `menus` 테이블 행 (snake_case). `sold_out_date` 는 date 라 `YYYY-MM-DD` 문자열로 온다. */
export interface MenuRow {
  id: number;
  food_truck_id: number;
  name: string;
  price: number;
  sold_out_date: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

export function toMenu(row: MenuRow): Menu {
  return {
    id: Number(row.id),
    foodTruckId: Number(row.food_truck_id),
    name: row.name,
    price: Number(row.price),
    soldOutDate: row.sold_out_date ?? null,
    isActive: row.is_active,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** `menus` 테이블만 다룬다. Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다. */
@Injectable()
export class MenusRepository {
  private readonly logger = new Logger(MenusRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  /** 트럭의 메뉴 목록(비활성 포함). 등록 순(id 오름차순). 없으면 빈 배열. */
  async findByFoodTruck(foodTruckId: number): Promise<Menu[]> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('food_truck_id', foodTruckId)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('findByFoodTruck', error);
    }
    return ((data ?? []) as MenuRow[]).map(toMenu);
  }

  /**
   * 트럭의 판매 중(`is_active = true`) 메뉴만. 등록 순(id 오름차순). 없으면 빈 배열.
   * 준비 중 영업 세션의 메뉴 목록(STORE-SESSION-1)에 쓴다.
   */
  async findActiveByFoodTruck(foodTruckId: number): Promise<Menu[]> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('food_truck_id', foodTruckId)
      .eq('is_active', true)
      .order('id', { ascending: true });
    if (error) {
      throw this.fail('findActiveByFoodTruck', error);
    }
    return ((data ?? []) as MenuRow[]).map(toMenu);
  }

  /** 새 메뉴는 품절 아님(`sold_out_date` null)·판매 중(`is_active` 기본값 true)으로 만든다. */
  async create(input: CreateMenuInput): Promise<Menu> {
    const { data, error } = await this.client
      .from(TABLE)
      .insert({
        food_truck_id: input.foodTruckId,
        name: input.name,
        price: input.price,
      })
      .select('*')
      .single();
    if (error) {
      throw this.fail('create', error);
    }
    return toMenu(data as MenuRow);
  }

  /**
   * 트럭의 메뉴 하나를 고친다. 고친 메뉴를 돌려주고, 없으면(없는 id 이거나 다른 트럭의 메뉴) null.
   * `patch.isActive` 가 undefined 면 `is_active` 는 바꾸지 않는다.
   */
  async updateInFoodTruck(
    foodTruckId: number,
    menuId: number,
    patch: MenuPatch,
  ): Promise<Menu | null> {
    const values: Record<string, unknown> = {
      name: patch.name,
      price: patch.price,
      sold_out_date: patch.soldOutDate,
    };
    if (patch.isActive !== undefined) {
      values.is_active = patch.isActive;
    }
    const { data, error } = await this.client
      .from(TABLE)
      .update(values)
      .eq('id', menuId)
      .eq('food_truck_id', foodTruckId)
      .select('*');
    if (error) {
      throw this.fail('updateInFoodTruck', error);
    }
    const [row] = (data ?? []) as MenuRow[];
    return row ? toMenu(row) : null;
  }

  /**
   * 트럭의 메뉴 여러 개를 판매 중(`is_active = true`)으로 되살린다(MENU-5).
   * 이름·가격·품절 날짜는 바꾸지 않는다. 갱신된 메뉴를 id 오름차순으로 돌려준다
   * (그 사이 지워졌거나 다른 트럭의 메뉴인 id 는 빠진다). `menuIds` 가 비면 조회하지 않고 빈 배열.
   */
  async activateInFoodTruck(
    foodTruckId: number,
    menuIds: number[],
  ): Promise<Menu[]> {
    if (menuIds.length === 0) {
      return [];
    }
    const { data, error } = await this.client
      .from(TABLE)
      .update({ is_active: true })
      .eq('food_truck_id', foodTruckId)
      .in('id', menuIds)
      .select('*');
    if (error) {
      throw this.fail('activateInFoodTruck', error);
    }
    return ((data ?? []) as MenuRow[]).map(toMenu).sort((a, b) => a.id - b.id);
  }

  /** 트럭의 메뉴 하나. 없으면(없는 id 이거나 다른 트럭의 메뉴) null. */
  async findInFoodTruck(
    foodTruckId: number,
    menuId: number,
  ): Promise<Menu | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('id', menuId)
      .eq('food_truck_id', foodTruckId);
    if (error) {
      throw this.fail('findInFoodTruck', error);
    }
    const [row] = (data ?? []) as MenuRow[];
    return row ? toMenu(row) : null;
  }

  /**
   * 품절 토글(MENU-6)용 조건부 갱신. `sold_out_date` 가 아직 `expected` 일 때만 `next` 로 바꾼다.
   * 바꾼 메뉴를 돌려주고, 0행이면(그 사이 다른 요청이 값을 바꿨거나 메뉴가 사라짐) null.
   */
  async toggleSoldOut(
    foodTruckId: number,
    menuId: number,
    expected: string | null,
    next: string | null,
  ): Promise<Menu | null> {
    const query = this.client
      .from(TABLE)
      .update({ sold_out_date: next })
      .eq('id', menuId)
      .eq('food_truck_id', foodTruckId);
    const guarded =
      expected === null
        ? query.is('sold_out_date', null)
        : query.eq('sold_out_date', expected);
    const { data, error } = await guarded.select('*');
    if (error) {
      throw this.fail('toggleSoldOut', error);
    }
    const [row] = (data ?? []) as MenuRow[];
    return row ? toMenu(row) : null;
  }

  /**
   * 트럭의 메뉴 하나를 지운다. 지운 행이 있으면 true, 없으면(없는 id 이거나 다른 트럭의 메뉴) false.
   * 지난 영업 세션의 메뉴 스냅샷(`session_menus`)은 FK(on delete set null)로 menu_id 만 null 이 되고 이름·가격은 남는다.
   */
  async deleteInFoodTruck(
    foodTruckId: number,
    menuId: number,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from(TABLE)
      .delete()
      .eq('id', menuId)
      .eq('food_truck_id', foodTruckId)
      .select('id');
    if (error) {
      throw this.fail('deleteInFoodTruck', error);
    }
    return (data ?? []).length > 0;
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `${TABLE}.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
