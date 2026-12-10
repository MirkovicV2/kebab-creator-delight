import fs from "node:fs";
import { seedCatalog } from "./catalog-seed.mjs";

// Only used by the local rehearsal and the automated test runners.
export async function provisionTestDB(db) {
  const dir = new URL("../migrations/", import.meta.url);
  await db.prepare("CREATE TABLE IF NOT EXISTS fixture_migrations (file TEXT PRIMARY KEY)").run();
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (await db.prepare("SELECT file FROM fixture_migrations WHERE file=?").bind(file).first()) continue;
    const sql = fs.readFileSync(new URL(file, dir), "utf8").replace(/^--[^\n]*$/gm, "");
    const statements = sql
      .split(/;[ \t]*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch([
      ...statements.map((s) => db.prepare(s)),
      db.prepare("INSERT INTO fixture_migrations(file) VALUES(?)").bind(file),
    ]);
  }
  await seedCatalog(db);
}
