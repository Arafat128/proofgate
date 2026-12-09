// Read-only export of the local SQLite store to a JSON backup.
// Usage: node server/scripts/export-data.mjs [sqlite-path] [out-file]
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const src = resolve(process.argv[2] ?? process.env.SQLITE_PATH ?? resolve(root, "server/data/proofgate.sqlite"));
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
const out = resolve(process.argv[3] ?? resolve(root, "backups", `proofgate-export-${stamp}.json`));

if (!existsSync(src)) {
  console.error(`SQLite file not found: ${src}`);
  process.exit(1);
}

const db = new DatabaseSync(src, { readOnly: true });
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all()
  .map((r) => r.name);

const dump = { format: "proofgate-export", version: 1, exportedAt: new Date().toISOString(), tables: {} };
for (const t of tables) {
  const columns = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const rows = db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }));
  dump.tables[t] = { columns, rows };
}
db.close();

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(dump));
console.log(`Exported to ${out}`);
for (const t of tables) console.log(`${t}: ${dump.tables[t].rows.length}`);
