import { readFileSync } from "node:fs";

const json = (file) =>
  JSON.parse(readFileSync(new URL("../src/features/menu/data/" + file + ".json", import.meta.url), "utf8"));
const cents = (euros = 0) => Math.round(euros * 100);
const minute = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export async function seedCatalog(db) {
  const statements = [];
  function insert(table, fields) {
    const keys = Object.keys(fields);
    const sql =
      "INSERT INTO " +
      table +
      " (" +
      keys.join(",") +
      ") VALUES (" +
      keys.map(() => "?").join(",") +
      ") ON CONFLICT DO NOTHING";
    statements.push(db.prepare(sql).bind(...Object.values(fields)));
  }
  const catalog = json("catalog");
  const { openingHours, serviceAreas, ...restaurant } = json("restaurant");
  const allergens = json("allergens");
  insert("restaurant", {
    id: 1,
    document: JSON.stringify({ ...restaurant, allergenDisclaimer: allergens.disclaimer }),
  });
  openingHours.forEach(({ day, time }, index) => {
    const windows =
      time === "Cerrado" ? [] : time.split(" / ").map((range) => range.split(" - ").map(minute));
    insert("opening_hours", {
      weekday: index + 1,
      label: day,
      display: time,
      windows: JSON.stringify(windows),
    });
  });
  serviceAreas.forEach((name, index) => {
    // Deliberately fictitious delivery streets until the restaurant supplies its coverage.
    insert("zones", {
      id: "zona-" + (index + 1),
      name,
      postcode: "28523",
      streets: JSON.stringify(["Calle de Prueba " + name]),
      minimum_cents: 1200,
      fee_cents: 250,
    });
  });
  allergens.definitions.forEach((definition, sort) =>
    insert("allergens", { id: definition.id, sort, document: JSON.stringify(definition) }),
  );
  for (const { options, ...group } of catalog.modifiers) {
    insert("modifier_groups", { id: group.id, document: JSON.stringify(group) });
    options.forEach(({ price, ...option }, sort) =>
      insert("options", {
        group_id: group.id,
        id: option.id,
        sort,
        price_cents: cents(price),
        document: JSON.stringify(option),
      }),
    );
  }
  catalog.categories.forEach(({ products, ...category }, sort) => {
    insert("categories", { id: category.id, sort, document: JSON.stringify(category) });
    products.forEach(({ price, modifierGroups = [], ...product }, position) => {
      insert("products", {
        id: product.id,
        category_id: category.id,
        sort: position,
        price_cents: cents(price),
        document: JSON.stringify(product),
      });
      modifierGroups.forEach((group_id, index) =>
        insert("product_groups", { product_id: product.id, group_id, sort: index }),
      );
    });
  });
  for (let start = 0; start < statements.length; start += 50)
    await db.batch(statements.slice(start, start + 50));
}
