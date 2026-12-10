import type {
  CreateLocationInput,
  Location,
} from '../../src/locations/location.model.js';

/** numeric(10, 7) 처럼 소수 7자리로 맞춘다. */
function toNumeric7(value: number): number {
  return Number(value.toFixed(7));
}

/** 실제 Supabase 대신 쓰는 메모리 장소 저장소. id 는 DB identity 처럼 다시 쓰지 않는다. */
export class InMemoryLocationsRepository {
  readonly locations = new Map<number, Location>();
  private nextId = 1;

  findByFoodTruck(foodTruckId: number): Promise<Location[]> {
    return Promise.resolve(
      [...this.locations.values()]
        .filter((location) => location.foodTruckId === foodTruckId)
        .sort((a, b) => a.id - b.id),
    );
  }

  findInFoodTruck(
    foodTruckId: number,
    locationId: number,
  ): Promise<Location | null> {
    const location = this.locations.get(locationId);
    return Promise.resolve(
      location && location.foodTruckId === foodTruckId ? { ...location } : null,
    );
  }

  create(input: CreateLocationInput): Promise<Location> {
    const location: Location = {
      id: this.nextId,
      ...input,
      latitude: toNumeric7(input.latitude),
      longitude: toNumeric7(input.longitude),
      isFavorite: false,
      createdAt: new Date(),
    };
    this.locations.set(location.id, location);
    this.nextId += 1;
    return Promise.resolve(location);
  }

  deleteInFoodTruck(foodTruckId: number, locationId: number): Promise<boolean> {
    const location = this.locations.get(locationId);
    if (!location || location.foodTruckId !== foodTruckId) {
      return Promise.resolve(false);
    }
    this.locations.delete(locationId);
    return Promise.resolve(true);
  }

  setFavorite(
    foodTruckId: number,
    locationId: number,
    isFavorite: boolean,
  ): Promise<Location | null> {
    const location = this.locations.get(locationId);
    if (!location || location.foodTruckId !== foodTruckId) {
      return Promise.resolve(null);
    }
    const updated: Location = { ...location, isFavorite };
    this.locations.set(locationId, updated);
    return Promise.resolve({ ...updated });
  }

  clear(): void {
    this.locations.clear();
  }
}
