// Usage: DATABASE_URL=postgres://… npx tsx scripts/import-data.ts <export.json> [--dry-run] [--with-sessions]
import { readFileSync } from "node:fs";
import { openDb } from "../src/db.js";
import { importDump, type ExportDump } from "../src/import-data.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error("Usage: DATABASE_URL=postgres://… tsx scripts/import-data.ts <export.json> [--dry-run] [--with-sessions]");
  process.exit(1);
}
const dump = JSON.parse(readFileSync(file, "utf8")) as ExportDump;
let target = "database";
try {
  target = new URL(url).host;
} catch { /* sqlite path */ }
const db = openDb(url);
try {
  await db.whenReady();
  console.log(`Importing ${file} into ${target}${args.includes("--dry-run") ? " (dry run)" : ""}`);
  const report = await importDump(db, dump, { dryRun: args.includes("--dry-run"), withSessions: args.includes("--with-sessions") });
  for (const r of report) console.log(`${r.table}: ${r.inFile} in file, ${r.inserted} inserted, ${r.skipped} skipped`);
} finally {
  await db.close();
}
