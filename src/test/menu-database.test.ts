import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import catalog from "@/features/menu/data/catalog.json";
import { allergenDefinitions, getMenuProduct, getMenuProducts, menuCategories, menuProducts, db } from "./catalog-fixture";
import { readCatalog } from "@/server/catalog";

describe("persistent D1 menu", () => {
  it("preserves the published category and product order when using indexed queries", () => {
    expect(menuProducts).toHaveLength(96);
    expect(menuCategories).toHaveLength(9);
    expect(menuCategories.map(({ id }) => id)).toEqual(catalog.categories.map(({ id }) => id));

    for (const category of catalog.categories) {
      expect(getMenuProducts(category.id).map(({ id }) => id)).toEqual(category.products.map(({ id }) => id));
    }
  });

  it("returns empty results for unknown documents", () => {
    expect(getMenuProducts("missing-category")).toEqual([]);
    expect(getMenuProduct("missing-product")).toBeUndefined();
  });

  it("keeps all photo files, allergens and option references valid", () => {
    const allergenIds = new Set(allergenDefinitions.map(({ id }) => id));
    for (const product of menuProducts) {
      expect(product.image, product.id).not.toBeUndefined();
      expect(Number.isFinite(product.price) && product.price >= 0, product.id).toBe(true);
      expect(product.longDescription, product.id).toBeTruthy();
      if (product.image) {
        expect(existsSync(path.join(process.cwd(), "public", product.image.slice(1))), product.id).toBe(true);
      }
      for (const allergen of product.allergens) expect(allergenIds.has(allergen.id), product.id).toBe(true);
      for (const group of product.modifierGroups) {
        expect(group.options.length, group.id).toBeGreaterThan(0);
        expect(new Set(group.options.map(({ id }) => id)).size, group.id).toBe(group.options.length);
      }
    }
  });

  it("enforces unique product IDs and valid modifier references in D1", async () => {
    await expect(db.prepare("INSERT INTO products SELECT * FROM products LIMIT 1").run()).rejects.toThrow();
    await expect(db.prepare("INSERT INTO product_groups VALUES(?,?,0)").bind(menuProducts[0].id, "missing-modifier").run()).rejects.toThrow();
  });

  it("reads prices and option names afresh on each request", async () => {
    const current = await readCatalog(db);
    const product = current.products.find(p => p.id === "turkish-specialties-kebab")!;
    product.price = 99;
    product.modifierGroups[0].options[0].name = "Changed";
    const fresh = (await readCatalog(db)).products.find(p => p.id === product.id)!;
    expect(fresh.price).toBe(7);
    expect(fresh.modifierGroups[0].options[0].name).toBe("Pollo");
  });
});
