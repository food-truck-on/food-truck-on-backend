import { CreateFoodTruckRequestDto } from './create-food-truck-request.dto.js';

/**
 * FOOD-TRUCK-3 본문. `name`·`description` 규칙은 등록(FOOD-TRUCK-2)과 같다.
 * PUT 이므로 `description` 을 생략하면 소개글을 지운다(null 로 저장).
 */
export class UpdateFoodTruckRequestDto extends CreateFoodTruckRequestDto {}
