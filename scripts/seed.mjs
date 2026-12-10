import { withLocalDB } from "./local-d1.mjs";
import { seedCatalog } from "./catalog-seed.mjs";
await withLocalDB(async (db) => {
  await seedCatalog(db);
  const row = await db.prepare("SELECT COUNT(*) AS count FROM products").first();
  console.log("Productos disponibles en el catálogo local:", row.count);
});
