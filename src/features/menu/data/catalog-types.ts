import type { AllergenDefinition, MenuCategory, MenuProduct } from "./types";
import type restaurant from "./restaurant.json";
import type { DeliverySettings } from "@/features/orders/delivery";
export interface Zone {
  id: string;
  name: string;
  postcode: string;
  streets: string[];
  minimumCents: number;
  feeCents: number;
}
export interface Hours {
  weekday: number;
  day: string;
  time: string;
  windows: [number, number][];
}
export interface Catalog {
  delivery: Omit<DeliverySettings, "zones">;
  categories: MenuCategory[];
  products: MenuProduct[];
  allergens: AllergenDefinition[];
  info: typeof restaurant;
  hours: Hours[];
  zones: Zone[];
  paused: boolean;
  revision: number;
}
