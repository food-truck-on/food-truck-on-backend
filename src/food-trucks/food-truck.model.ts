/** 도메인 푸드트럭. DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface FoodTruck {
  id: number;
  ownerId: number;
  name: string;
  shareSlug: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateFoodTruckInput {
  ownerId: number;
  name: string;
  shareSlug: string;
}
