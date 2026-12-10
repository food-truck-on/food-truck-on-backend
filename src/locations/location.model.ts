/** 도메인 자주 가는 장소. DB 행(snake_case)과 달리 camelCase 를 쓴다. */
export interface Location {
  id: number;
  foodTruckId: number;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  /** 목록 맨 위 고정(별) 여부. 새 장소는 false */
  isFavorite: boolean;
  createdAt: Date;
}

export interface CreateLocationInput {
  foodTruckId: number;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}
