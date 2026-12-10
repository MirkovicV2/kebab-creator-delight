import { afterAll } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { D1Database } from "@cloudflare/workers-types";
import { readCatalog } from "@/server/catalog";
import { provisionTestDB } from "../../scripts/test-database.mjs";

const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false });
afterAll(() => proxy.dispose());
export const db = proxy.env.DB;
await provisionTestDB(db);
const catalog = await readCatalog(db);
export const menuProducts = catalog.products,
  menuCategories = catalog.categories,
  allergenDefinitions = catalog.allergens;
export const getMenuProducts = (category: string) => menuProducts.filter((p) => p.categoryId === category);
export const getMenuProduct = (id: string) => menuProducts.find((p) => p.id === id);
