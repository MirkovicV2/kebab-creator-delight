import allergens from "./allergens.json";
import restaurantInfo from "./restaurant.json";
import type { AllergenDefinition } from "./types";

export type * from "./types";
export { restaurantInfo };
export { menuImageMap } from "./images";
export { getMenuProduct, getMenuProducts, menuCategories, menuDatabase, menuProducts } from "./database";

export const allergenDefinitions = allergens.definitions as AllergenDefinition[];
export const allergenDisclaimer = allergens.disclaimer;

export const primaryRestaurantPhone = {
  label: "Fijo",
  href: `tel:+34${restaurantInfo.phone}`,
  display: restaurantInfo.phone,
};

export const restaurantPhones = [primaryRestaurantPhone];
