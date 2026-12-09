import type { Db } from "./db.js";

export interface ExportDump {
  format: string;
  version: number;
  exportedAt: string;
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
}

/** Parents before children. auth_nonces are short-lived and never imported. */
const TABLE_ORDER = [
  "campaigns",
  "rules",
  "submissions",
  "sybil_blocks",
  "campaign_visits",
  "proof_starts",
  "template_requests",
  "template_request_votes",
  "custom_templates",
  "organizers",
  "auth_sessions",
] as const;

export interface ImportOptions {
  /** Count rows only; write nothing. */
  dryRun?: boolean;
  /** Keep organizer sign-in sessions that have not expired. Off by default: users just sign in again. */
  withSessions?: boolean;
  now?: number;
}

export interface ImportReport {
  table: string;
  inFile: number;
  inserted: number;
  skipped: number;
}

async function targetColumns(db: Db, table: string): Promise<Set<string>> {
  if (db.kind === "postgres") {
    const rows = await db
      .prepare("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?")
      .all(table);
    return new Set(rows.map((r) => String(r.name)));
  }
  const rows = await db.prepare(`PRAGMA table_info(${table})`).all();
  return new Set(rows.map((r) => String(r.name)));
}

/** Copies an export file into the database. Safe to re-run: existing rows are kept, never overwritten. */
export async function importDump(db: Db, dump: ExportDump, opts: ImportOptions = {}): Promise<ImportReport[]> {
  if (dump.format !== "proofgate-export" || dump.version !== 1) throw new Error("Unrecognised export file");
  const now = opts.now ?? Date.now();
  const report: ImportReport[] = [];
  await db.transaction(async (tx) => {
    for (const table of TABLE_ORDER) {
      const part = dump.tables[table];
      if (!part) continue;
      let rows = part.rows;
      if (table === "auth_sessions") rows = opts.withSessions ? rows.filter((r) => Number(r.expires_at) > now) : [];
      const have = await targetColumns(tx, table);
      const cols = part.columns.filter((c) => have.has(c));
      let inserted = 0;
      if (!opts.dryRun && rows.length) {
        const stmt = tx.prepare(
          `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ON CONFLICT DO NOTHING`,
        );
        for (const row of rows) inserted += (await stmt.run(...cols.map((c) => row[c] ?? null))).changes;
      }
      if (!opts.dryRun && table === "proof_starts" && tx.kind === "postgres" && rows.length) {
        await tx.exec("SELECT setval(pg_get_serial_sequence('proof_starts', 'id'), (SELECT MAX(id) FROM proof_starts))");
      }
      report.push({ table, inFile: part.rows.length, inserted: opts.dryRun ? 0 : inserted, skipped: opts.dryRun ? rows.length : rows.length - inserted });
    }
  });
  return report;
}
