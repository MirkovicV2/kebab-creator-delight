import fs from "node:fs";
import { seedCatalog } from "./catalog-seed.mjs";

// Only receives disposable bindings passed by a test runner.
export async function provisionTestDB(db) {
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = fs.readFileSync(new URL(file, dir), "utf8").replace(/^--[^\n]*$/gm, "");
    const statements = sql
      .split(/;[ \t]*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  await seedCatalog(db);
}
