import type { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { AttCondition, RuleKind } from "./types.js";
import { PgDb, SqliteDb, type Db } from "./sql.js";
import { PG_MIGRATIONS } from "./schema-pg.js";

export type { Db } from "./sql.js";

export interface RuleRow {
  campaignId: string;
  idx: number;
  kind: RuleKind;
  label: string;
  templateId: string;
  attConditions: AttCondition[][] | null;
  additionParams: string | null;
  /** below = filled by calibration from a real attestation (mirrors on-chain Rule) */
  fingerprint: string | null;
  conditionsHash: string | null;
  passKey: string | null;
  passValue: string | null;
  sourceKey: string | null;
}

export interface CampaignRow {
  id: string;
  name: string;
  description: string;
  logoUrl: string;
  websiteUrl: string;
  maxAgeSeconds: number;
  startTime: number; // unix seconds, 0 = open
  endTime: number; // 0 = none
  chainCampaignId: number | null;
  createdAt: number;
  /** Hidden from Explore and the organizer list; used to test a submitted template. */
  isTest: boolean;
  /** When true, Results may show a public X handle if a rule proves screen_name. Default false. */
  showPublicHandle: boolean;
  /** Lowercase 0x organizer wallet, or null for campaigns created before wallet sign-in. */
  ownerWallet: string | null;
  rules: RuleRow[];
}

export interface SubmissionRow {
  campaignId: string;
  ruleIdx: number;
  wallet: string; // lowercase
  sourceId: string | null; // keccak hash of the source account; never the raw id
  status: "verified" | "rejected";
  reason: string | null;
  attestation: string; // JSON — results APIs must redact before returning
  checks: unknown;
  txHash: string;
  createdAt: number;
}

export type SybilBlockSite = "server" | "contract";

export interface SybilBlockRow {
  id: string;
  campaignId: string;
  ruleIdx: number;
  accountHash: string;
  attemptedWallet: string;
  existingWallet: string;
  blockedAt: SybilBlockSite;
  txHash: string;
  createdAt: number;
}

export function isPostgresUrl(target: string): boolean {
  return /^postgres(ql)?:\/\//i.test(target.trim());
}

/** A postgres:// URL opens Postgres; anything else is a SQLite file path (or ":memory:"). */
export function openDb(target: string, opts: { schema?: string } = {}): Db {
  if (isPostgresUrl(target)) return PgDb.open(target, PG_MIGRATIONS, opts);
  if (target !== ":memory:") mkdirSync(dirname(target), { recursive: true });
  const sqlite = SqliteDb.open(target);
  initSqlite(sqlite.raw);
  return sqlite;
}

function initSqlite(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      max_age_seconds INTEGER NOT NULL,
      start_time INTEGER NOT NULL DEFAULT 0,
      end_time INTEGER NOT NULL DEFAULT 0,
      chain_campaign_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rules (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      template_id TEXT NOT NULL,
      att_conditions TEXT,
      addition_params TEXT,
      fingerprint TEXT,
      conditions_hash TEXT,
      pass_key TEXT,
      pass_value TEXT,
      source_key TEXT,
      PRIMARY KEY (campaign_id, idx)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      source_id TEXT,
      status TEXT NOT NULL,
      reason TEXT,
      attestation TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (campaign_id, rule_idx, wallet)
    );
    -- anti-Sybil mirror of the on-chain rule: one source account <-> one wallet, per campaign+rule
    CREATE UNIQUE INDEX IF NOT EXISTS uq_source ON submissions(campaign_id, rule_idx, source_id)
      WHERE status = 'verified' AND source_id IS NOT NULL;
  `);
  migrateCampaigns(db);
  migrateTemplateRequests(db);
  migrateResults(db);
  migrateAuth(db);
}

function migrateCampaigns(db: DatabaseSync) {
  const cols = (db.prepare("PRAGMA table_info(campaigns)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("logo_url")) db.exec("ALTER TABLE campaigns ADD COLUMN logo_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("website_url")) db.exec("ALTER TABLE campaigns ADD COLUMN website_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("is_test")) db.exec("ALTER TABLE campaigns ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("show_public_handle")) db.exec("ALTER TABLE campaigns ADD COLUMN show_public_handle INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("owner_wallet")) db.exec("ALTER TABLE campaigns ADD COLUMN owner_wallet TEXT");
}

function migrateResults(db: DatabaseSync) {
  const subCols = (db.prepare("PRAGMA table_info(submissions)").all() as { name: string }[]).map((c) => c.name);
  if (!subCols.includes("checks_json")) db.exec("ALTER TABLE submissions ADD COLUMN checks_json TEXT NOT NULL DEFAULT '[]'");
  if (!subCols.includes("tx_hash")) db.exec("ALTER TABLE submissions ADD COLUMN tx_hash TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sybil_blocks (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      account_hash TEXT NOT NULL,
      attempted_wallet TEXT NOT NULL,
      existing_wallet TEXT NOT NULL,
      blocked_at TEXT NOT NULL,
      tx_hash TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS campaign_visits (
      campaign_id TEXT NOT NULL,
      visitor_hash TEXT NOT NULL,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      hits INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (campaign_id, visitor_hash)
    );
    CREATE TABLE IF NOT EXISTS proof_starts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id TEXT NOT NULL,
      rule_idx INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

const j = <T>(s: unknown): T | null => (typeof s === "string" ? (JSON.parse(s) as T) : null);

function ruleFromRow(r: Record<string, unknown>): RuleRow {
  return {
    campaignId: r.campaign_id as string,
    idx: r.idx as number,
    kind: r.kind as RuleKind,
    label: r.label as string,
    templateId: r.template_id as string,
    attConditions: j<AttCondition[][]>(r.att_conditions),
    additionParams: (r.addition_params as string | null) ?? null,
    fingerprint: (r.fingerprint as string | null) ?? null,
    conditionsHash: (r.conditions_hash as string | null) ?? null,
    passKey: (r.pass_key as string | null) ?? null,
    passValue: (r.pass_value as string | null) ?? null,
    sourceKey: (r.source_key as string | null) ?? null,
  };
}

export async function insertCampaign(db: Db, c: Omit<CampaignRow, "createdAt" | "chainCampaignId" | "isTest" | "showPublicHandle" | "ownerWallet"> & { isTest?: boolean; showPublicHandle?: boolean; ownerWallet?: string | null }, now: number) {
  await db.transaction(async (tx) => {
    await tx.prepare(
      `INSERT INTO campaigns (id, name, description, logo_url, website_url, max_age_seconds, start_time, end_time, is_test, show_public_handle, owner_wallet, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(c.id, c.name, c.description, c.logoUrl ?? "", c.websiteUrl ?? "", c.maxAgeSeconds, c.startTime, c.endTime, c.isTest ? 1 : 0, c.showPublicHandle ? 1 : 0, c.ownerWallet ? c.ownerWallet.toLowerCase() : null, now);
    const ins = tx.prepare(
      `INSERT INTO rules (campaign_id, idx, kind, label, template_id, att_conditions, addition_params,
         fingerprint, conditions_hash, pass_key, pass_value, source_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of c.rules) {
      await ins.run(
        c.id, r.idx, r.kind, r.label, r.templateId,
        r.attConditions ? JSON.stringify(r.attConditions) : null,
        r.additionParams, r.fingerprint, r.conditionsHash, r.passKey, r.passValue, r.sourceKey,
      );
    }
  });
}

export async function getCampaign(db: Db, id: string): Promise<CampaignRow | null> {
  const c = await db.prepare("SELECT * FROM campaigns WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!c) return null;
  const rules = (await db.prepare("SELECT * FROM rules WHERE campaign_id = ? ORDER BY idx").all(id) as Record<string, unknown>[]).map(ruleFromRow);
  return {
    id: c.id as string,
    name: c.name as string,
    description: c.description as string,
    logoUrl: (c.logo_url as string | null) ?? "",
    websiteUrl: (c.website_url as string | null) ?? "",
    maxAgeSeconds: c.max_age_seconds as number,
    startTime: c.start_time as number,
    endTime: c.end_time as number,
    chainCampaignId: (c.chain_campaign_id as number | null) ?? null,
    createdAt: c.created_at as number,
    isTest: Number(c.is_test ?? 0) === 1,
    showPublicHandle: Number(c.show_public_handle ?? 0) === 1,
    ownerWallet: (c.owner_wallet as string | null) ?? null,
    rules,
  };
}

export async function listCampaigns(db: Db, opts: { includeTest?: boolean } = {}): Promise<CampaignRow[]> {
  const includeTest = opts.includeTest !== false;
  const ids = (
    includeTest
      ? await db.prepare("SELECT id FROM campaigns ORDER BY created_at DESC").all()
      : await db.prepare("SELECT id FROM campaigns WHERE COALESCE(is_test, 0) = 0 ORDER BY created_at DESC").all()
  ) as { id: string }[];
  const out: CampaignRow[] = [];
  for (const r of ids) out.push((await getCampaign(db, r.id))!);
  return out;
}


export async function deleteCampaign(db: Db, id: string): Promise<boolean> {
  if (!(await getCampaign(db, id))) return false;
  await db.transaction(async (tx) => {
    await tx.prepare("DELETE FROM submissions WHERE campaign_id = ?").run(id);
    await tx.prepare("DELETE FROM sybil_blocks WHERE campaign_id = ?").run(id);
    await tx.prepare("DELETE FROM campaign_visits WHERE campaign_id = ?").run(id);
    await tx.prepare("DELETE FROM proof_starts WHERE campaign_id = ?").run(id);
    await tx.prepare("DELETE FROM rules WHERE campaign_id = ?").run(id);
    await tx.prepare("DELETE FROM campaigns WHERE id = ?").run(id);
  });
  return true;
}

export async function setChainCampaignId(db: Db, id: string, chainId: number) {
  await db.prepare("UPDATE campaigns SET chain_campaign_id = ? WHERE id = ?").run(chainId, id);
}

export async function setMaxAgeSeconds(db: Db, id: string, maxAgeSeconds: number) {
  await db.prepare("UPDATE campaigns SET max_age_seconds = ? WHERE id = ?").run(maxAgeSeconds, id);
}

export async function setSchedule(db: Db, id: string, startTime: number, endTime: number) {
  await db.prepare("UPDATE campaigns SET start_time = ?, end_time = ? WHERE id = ?").run(startTime, endTime, id);
}

export async function setCampaignProfile(
  db: Db,
  id: string,
  v: { description?: string; logoUrl?: string; websiteUrl?: string; showPublicHandle?: boolean },
) {
  const cur = await getCampaign(db, id);
  if (!cur) return;
  await db.prepare("UPDATE campaigns SET description = ?, logo_url = ?, website_url = ?, show_public_handle = ? WHERE id = ?").run(
    v.description ?? cur.description,
    v.logoUrl !== undefined ? v.logoUrl : cur.logoUrl,
    v.websiteUrl !== undefined ? v.websiteUrl : cur.websiteUrl,
    (v.showPublicHandle !== undefined ? v.showPublicHandle : cur.showPublicHandle) ? 1 : 0,
    id,
  );
}

/** Campaign ids a wallet has submitted to, newest activity first. */
export async function walletCampaignIds(db: Db, wallet: string): Promise<string[]> {
  const rows = await db.prepare(
    "SELECT campaign_id AS id, MAX(created_at) AS latest FROM submissions WHERE wallet = ? GROUP BY campaign_id ORDER BY latest DESC",
  ).all(wallet.toLowerCase()) as { id: string }[];
  return rows.map((r) => r.id);
}

export async function updateRuleCalibration(
  db: Db,
  campaignId: string,
  idx: number,
  v: Pick<RuleRow, "fingerprint" | "conditionsHash" | "passKey" | "passValue" | "sourceKey">,
) {
  await db.prepare(
    `UPDATE rules SET fingerprint = ?, conditions_hash = ?, pass_key = ?, pass_value = ?, source_key = ?
     WHERE campaign_id = ? AND idx = ?`,
  ).run(v.fingerprint, v.conditionsHash, v.passKey, v.passValue, v.sourceKey, campaignId, idx);
}

export async function saveSubmission(db: Db, s: SubmissionRow) {
  await db.prepare(
    `INSERT INTO submissions (campaign_id, rule_idx, wallet, source_id, status, reason, attestation, checks_json, tx_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(campaign_id, rule_idx, wallet) DO UPDATE SET
       source_id = excluded.source_id, status = excluded.status, reason = excluded.reason,
       attestation = excluded.attestation, checks_json = excluded.checks_json,
       tx_hash = CASE WHEN excluded.tx_hash != '' THEN excluded.tx_hash ELSE submissions.tx_hash END,
       created_at = excluded.created_at`,
  ).run(
    s.campaignId, s.ruleIdx, s.wallet, s.sourceId, s.status, s.reason, s.attestation,
    s.checks ? JSON.stringify(s.checks) : "[]", s.txHash ?? "", s.createdAt,
  );
}

export async function setSubmissionTxHash(db: Db, campaignId: string, ruleIdx: number, wallet: string, txHash: string): Promise<{ ok: boolean; reason?: "missing" | "conflict" }> {
  const row = await db.prepare(
    "SELECT tx_hash FROM submissions WHERE campaign_id = ? AND rule_idx = ? AND wallet = ? AND status = 'verified'",
  ).get(campaignId, ruleIdx, wallet.toLowerCase()) as { tx_hash: string } | undefined;
  if (!row) return { ok: false, reason: "missing" };
  if (row.tx_hash && row.tx_hash !== txHash) return { ok: false, reason: "conflict" };
  if (row.tx_hash === txHash) return { ok: true };
  await db.prepare(
    "UPDATE submissions SET tx_hash = ? WHERE campaign_id = ? AND rule_idx = ? AND wallet = ? AND status = 'verified'",
  ).run(txHash, campaignId, ruleIdx, wallet.toLowerCase());
  return { ok: true };
}

export async function campaignCount(db: Db): Promise<number> {
  const row = await db.prepare("SELECT count(*) AS n FROM campaigns").get() as { n: number };
  return Number(row.n);
}

/**
 * File-backed snapshot. Never deletes or replaces the live database.
 * Startup / delete use this so a wipe is recoverable. Skips :memory: and missing files.
 * Keeps the newest 7 dated copies.
 */
export async function snapshotDatabase(db: Db, sqlitePath: string, reason: string): Promise<string | null> {
  if (db.kind !== "sqlite" || !sqlitePath || sqlitePath === ":memory:") return null;
  if (await campaignCount(db) === 0 && reason === "startup") return null;
  const abs = isAbsolute(sqlitePath) ? sqlitePath : resolve(sqlitePath);
  if (!existsSync(abs)) return null;
  try {
    await db.exec("PRAGMA wal_checkpoint(PASSIVE)");
  } catch { /* best-effort */ }
  const dir = join(dirname(abs), "backups");
  mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const dest = join(dir, `proofgate-${day}-${reason}.sqlite`);
  if (existsSync(dest)) return dest;
  try {
    const escaped = dest.replaceAll("\\", "/").replace(/'/g, "''");
    await db.exec(`VACUUM INTO '${escaped}'`);
  } catch {
    copyFileSync(abs, dest);
  }
  const keep = 7;
  const files = readdirSync(dir)
    .filter((f) => f.startsWith("proofgate-") && f.endsWith(".sqlite"))
    .map((f) => ({ f, t: existsSync(join(dir, f)) ? 0 : 0, path: join(dir, f) }))
    .sort();
  // delete oldest by name (dated prefix) if more than keep
  if (files.length > keep) {
    for (const extra of files.slice(0, files.length - keep)) {
      try { unlinkSync(extra.path); } catch { /* ignore */ }
    }
  }
  return dest;
}

export async function findSourceOwner(db: Db, campaignId: string, ruleIdx: number, sourceId: string): Promise<string | null> {
  const r = await db
    .prepare("SELECT wallet FROM submissions WHERE campaign_id = ? AND rule_idx = ? AND source_id = ? AND status = 'verified'")
    .get(campaignId, ruleIdx, sourceId) as { wallet: string } | undefined;
  return r?.wallet ?? null;
}

export async function walletSubmissions(db: Db, campaignId: string, wallet: string): Promise<SubmissionRow[]> {
  return (
    await db.prepare("SELECT * FROM submissions WHERE campaign_id = ? AND wallet = ? ORDER BY rule_idx").all(campaignId, wallet.toLowerCase()) as Record<string, unknown>[]
  ).map(subFromRow);
}

export async function verifiedSubmissions(db: Db, campaignId: string): Promise<SubmissionRow[]> {
  return (
    await db.prepare("SELECT * FROM submissions WHERE campaign_id = ? AND status = 'verified'").all(campaignId) as Record<string, unknown>[]
  ).map(subFromRow);
}

function parseJsonCol(raw: unknown): unknown {
  if (!raw || typeof raw !== "string" || !raw.trim()) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function subFromRow(r: Record<string, unknown>): SubmissionRow {
  return {
    campaignId: r.campaign_id as string,
    ruleIdx: r.rule_idx as number,
    wallet: r.wallet as string,
    sourceId: (r.source_id as string | null) ?? null,
    status: r.status as "verified" | "rejected",
    reason: (r.reason as string | null) ?? null,
    attestation: r.attestation as string,
    checks: parseJsonCol(r.checks_json),
    txHash: (r.tx_hash as string) ?? "",
    createdAt: r.created_at as number,
  };
}

export async function listSubmissions(db: Db, campaignId: string): Promise<SubmissionRow[]> {
  return (
    await db.prepare("SELECT * FROM submissions WHERE campaign_id = ? ORDER BY created_at ASC").all(campaignId) as Record<string, unknown>[]
  ).map(subFromRow);
}

export async function setSubmissionSourceId(db: Db, campaignId: string, ruleIdx: number, wallet: string, sourceId: string) {
  await db.prepare(
    "UPDATE submissions SET source_id = ? WHERE campaign_id = ? AND rule_idx = ? AND wallet = ? AND status = 'verified'",
  ).run(sourceId, campaignId, ruleIdx, wallet.toLowerCase());
}

export type ParticipantStatus = "qualified" | "not_eligible" | "in_progress";

export interface Participant {
  wallet: string;
  date: number;
  status: ParticipantStatus;
  rulesProven: number;
  totalRules: number;
}

/** One row per wallet: qualified if every rule is verified. No attestation / source values. */
export async function listParticipants(db: Db, campaignId: string, totalRules: number): Promise<Participant[]> {
  const subs = await listSubmissions(db, campaignId);
  const byWallet = new Map<string, SubmissionRow[]>();
  for (const s of subs) {
    const arr = byWallet.get(s.wallet) ?? [];
    arr.push(s);
    byWallet.set(s.wallet, arr);
  }
  const out: Participant[] = [];
  for (const [wallet, rows] of byWallet) {
    const latest = rows.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    const verifiedIdx = new Set(rows.filter((r) => r.status === "verified").map((r) => r.ruleIdx));
    const anyRejected = rows.some((r) => r.status === "rejected") && verifiedIdx.size < totalRules;
    const rulesProven = verifiedIdx.size;
    const status: ParticipantStatus =
      totalRules > 0 && rulesProven >= totalRules ? "qualified" : anyRejected ? "not_eligible" : "in_progress";
    out.push({ wallet, date: latest.createdAt, status, rulesProven, totalRules });
  }
  out.sort((a, b) => b.date - a.date);
  return out;
}

function migrateTemplateRequests(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS template_requests (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      source_url TEXT NOT NULL,
      example_condition TEXT NOT NULL,
      project_name TEXT NOT NULL DEFAULT '',
      contact_x TEXT NOT NULL DEFAULT '',
      contact_telegram TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      wallet TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      owner_note TEXT NOT NULL DEFAULT '',
      template_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS template_request_votes (
      request_id TEXT NOT NULL REFERENCES template_requests(id) ON DELETE CASCADE,
      voter_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (request_id, voter_key)
    );
    CREATE TABLE IF NOT EXISTS custom_templates (
      template_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'custom',
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      source_key TEXT,
      suggested_conditions TEXT,
      request_id TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  const reqCols = (db.prepare("PRAGMA table_info(template_requests)").all() as { name: string }[]).map((c) => c.name);
  const addReq = (name: string, def: string) => {
    if (!reqCols.includes(name)) db.exec(`ALTER TABLE template_requests ADD COLUMN ${name} ${def}`);
  };
  addReq("kind", "TEXT NOT NULL DEFAULT 'request'");
  addReq("http_method", "TEXT NOT NULL DEFAULT ''");
  addReq("fields_json", "TEXT NOT NULL DEFAULT '[]'");
  addReq("test_steps", "TEXT NOT NULL DEFAULT ''");
  addReq("sample_attestation", "TEXT NOT NULL DEFAULT ''");
  addReq("public_fields", "TEXT NOT NULL DEFAULT ''");
  addReq("app_id", "TEXT NOT NULL DEFAULT ''");
  addReq("attested_no_secrets", "INTEGER NOT NULL DEFAULT 0");
  addReq("auto_checks", "TEXT NOT NULL DEFAULT ''");
  addReq("fingerprint", "TEXT NOT NULL DEFAULT ''");
  addReq("test_campaign_id", "TEXT NOT NULL DEFAULT ''");
  const tmplCols = (db.prepare("PRAGMA table_info(custom_templates)").all() as { name: string }[]).map((c) => c.name);
  const addTmpl = (name: string, def: string) => {
    if (!tmplCols.includes(name)) db.exec(`ALTER TABLE custom_templates ADD COLUMN ${name} ${def}`);
  };
  addTmpl("community", "INTEGER NOT NULL DEFAULT 0");
  addTmpl("credit", "TEXT NOT NULL DEFAULT ''");
  addTmpl("fingerprint", "TEXT NOT NULL DEFAULT ''");
}

export type TemplateRequestKind = "request" | "submission";
export type TemplateRequestStatus = "new" | "in_progress" | "pending_review" | "changes_requested" | "done" | "declined";

export interface TemplateField {
  path: string;
  meaning: string;
  condition: string;
  valueType: string;
}

export interface TemplateRequestRow {
  id: string;
  kind: TemplateRequestKind;
  title: string;
  description: string;
  sourceUrl: string;
  exampleCondition: string;
  projectName: string;
  contactX: string;
  contactTelegram: string;
  contactEmail: string;
  wallet: string;
  status: TemplateRequestStatus;
  ownerNote: string;
  templateId: string;
  httpMethod: string;
  fields: TemplateField[];
  testSteps: string;
  sampleAttestation: string;
  publicFields: string;
  appId: string;
  attestedNoSecrets: boolean;
  autoChecks: unknown;
  fingerprint: string;
  testCampaignId: string;
  upvotes: number;
  createdAt: number;
  updatedAt: number;
}

export interface CustomTemplateRow {
  templateId: string;
  kind: string;
  title: string;
  notes: string;
  sourceKey: string | null;
  suggestedConditions: unknown;
  requestId: string | null;
  community: boolean;
  credit: string;
  fingerprint: string;
  createdAt: number;
}

function parseFields(raw: unknown): TemplateField[] {
  if (!raw || typeof raw !== "string" || !raw.trim()) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as TemplateField[]) : [];
  } catch {
    return [];
  }
}

function parseChecks(raw: unknown): unknown {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function requestFromRow(r: Record<string, unknown>, upvotes: number): TemplateRequestRow {
  return {
    id: r.id as string,
    kind: ((r.kind as string) || "request") as TemplateRequestKind,
    title: r.title as string,
    description: r.description as string,
    sourceUrl: r.source_url as string,
    exampleCondition: r.example_condition as string,
    projectName: (r.project_name as string) ?? "",
    contactX: (r.contact_x as string) ?? "",
    contactTelegram: (r.contact_telegram as string) ?? "",
    contactEmail: (r.contact_email as string) ?? "",
    wallet: (r.wallet as string) ?? "",
    status: r.status as TemplateRequestStatus,
    ownerNote: (r.owner_note as string) ?? "",
    templateId: (r.template_id as string) ?? "",
    httpMethod: (r.http_method as string) ?? "",
    fields: parseFields(r.fields_json),
    testSteps: (r.test_steps as string) ?? "",
    sampleAttestation: (r.sample_attestation as string) ?? "",
    publicFields: (r.public_fields as string) ?? "",
    appId: (r.app_id as string) ?? "",
    attestedNoSecrets: Number(r.attested_no_secrets ?? 0) === 1,
    autoChecks: parseChecks(r.auto_checks),
    fingerprint: (r.fingerprint as string) ?? "",
    testCampaignId: (r.test_campaign_id as string) ?? "",
    upvotes,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
  };
}

async function upvoteCount(db: Db, id: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM template_request_votes WHERE request_id = ?").get(id) as { n: number };
  return Number(row.n);
}

export async function insertTemplateRequest(
  db: Db,
  r: Omit<TemplateRequestRow, "ownerNote" | "upvotes" | "createdAt" | "updatedAt" | "testCampaignId" | "status"> & { status?: TemplateRequestStatus; templateId?: string; testCampaignId?: string },
  now: number,
): Promise<TemplateRequestRow> {
  const kind = r.kind ?? "request";
  const status = r.status ?? (kind === "submission" ? "pending_review" : "new");
  await db.prepare(
    `INSERT INTO template_requests (
      id, kind, title, description, source_url, example_condition, project_name,
      contact_x, contact_telegram, contact_email, wallet, status, owner_note, template_id,
      http_method, fields_json, test_steps, sample_attestation, public_fields, app_id,
      attested_no_secrets, auto_checks, fingerprint, test_campaign_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
  ).run(
    r.id, kind, r.title, r.description, r.sourceUrl, r.exampleCondition, r.projectName,
    r.contactX, r.contactTelegram, r.contactEmail, r.wallet, status, r.templateId ?? "",
    r.httpMethod ?? "", JSON.stringify(r.fields ?? []), r.testSteps ?? "", r.sampleAttestation ?? "",
    r.publicFields ?? "", r.appId ?? "", r.attestedNoSecrets ? 1 : 0,
    r.autoChecks ? JSON.stringify(r.autoChecks) : "", r.fingerprint ?? "", now, now,
  );
  return (await getTemplateRequest(db, r.id))!;
}

export async function getTemplateRequest(db: Db, id: string): Promise<TemplateRequestRow | null> {
  const r = await db.prepare("SELECT * FROM template_requests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return requestFromRow(r, await upvoteCount(db, id));
}

export async function listTemplateRequests(
  db: Db,
  filter?: { status?: TemplateRequestStatus; kind?: TemplateRequestKind },
): Promise<TemplateRequestRow[]> {
  let sql = "SELECT * FROM template_requests";
  const args: string[] = [];
  const where: string[] = [];
  if (filter?.status) { where.push("status = ?"); args.push(filter.status); }
  if (filter?.kind) { where.push("kind = ?"); args.push(filter.kind); }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += " ORDER BY created_at DESC";
  const rows = await db.prepare(sql).all(...args) as Record<string, unknown>[];
  const out: TemplateRequestRow[] = [];
  for (const r of rows) out.push(requestFromRow(r, await upvoteCount(db, r.id as string)));
  return out;
}

export async function listPublicTemplateRequests(db: Db): Promise<TemplateRequestRow[]> {
  const rows = await db.prepare("SELECT * FROM template_requests ORDER BY created_at DESC").all() as Record<string, unknown>[];
  const out: TemplateRequestRow[] = [];
  for (const r of rows) out.push(requestFromRow(r, await upvoteCount(db, r.id as string)));
  out.sort((a, b) => b.upvotes - a.upvotes || b.createdAt - a.createdAt);
  return out;
}

export async function countTemplateRequestsByStatus(db: Db, status: TemplateRequestStatus): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM template_requests WHERE status = ?").get(status) as { n: number };
  return Number(row.n);
}

export async function updateTemplateRequest(
  db: Db,
  id: string,
  patch: { status?: TemplateRequestStatus; ownerNote?: string; templateId?: string; testCampaignId?: string },
  now: number,
): Promise<TemplateRequestRow | null> {
  const cur = await getTemplateRequest(db, id);
  if (!cur) return null;
  const status = patch.status ?? cur.status;
  const ownerNote = patch.ownerNote !== undefined ? patch.ownerNote : cur.ownerNote;
  const templateId = patch.templateId !== undefined ? patch.templateId : cur.templateId;
  const testCampaignId = patch.testCampaignId !== undefined ? patch.testCampaignId : cur.testCampaignId;
  await db.prepare("UPDATE template_requests SET status = ?, owner_note = ?, template_id = ?, test_campaign_id = ?, updated_at = ? WHERE id = ?")
    .run(status, ownerNote, templateId, testCampaignId, now, id);
  return await getTemplateRequest(db, id);
}

export async function deleteTemplateRequest(db: Db, id: string): Promise<boolean> {
  if (!(await getTemplateRequest(db, id))) return false;
  await db.transaction(async (tx) => {
    await tx.prepare("DELETE FROM template_request_votes WHERE request_id = ?").run(id);
    await tx.prepare("UPDATE custom_templates SET request_id = NULL WHERE request_id = ?").run(id);
    await tx.prepare("DELETE FROM template_requests WHERE id = ?").run(id);
  });
  return true;
}

export async function upvoteTemplateRequest(db: Db, id: string, voterKey: string, now: number): Promise<{ upvotes: number } | "missing" | "duplicate"> {
  if (!await getTemplateRequest(db, id)) return "missing";
  try {
    await db.prepare("INSERT INTO template_request_votes (request_id, voter_key, created_at) VALUES (?, ?, ?)").run(id, voterKey, now);
  } catch {
    return "duplicate";
  }
  return { upvotes: await upvoteCount(db, id) };
}

export async function upsertCustomTemplate(db: Db, t: Omit<CustomTemplateRow, "createdAt">, now: number) {
  await db.prepare(
    `INSERT INTO custom_templates (template_id, kind, title, notes, source_key, suggested_conditions, request_id, community, credit, fingerprint, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(template_id) DO UPDATE SET
       kind = excluded.kind, title = excluded.title, notes = excluded.notes,
       source_key = excluded.source_key, suggested_conditions = excluded.suggested_conditions,
       request_id = COALESCE(excluded.request_id, custom_templates.request_id),
       community = excluded.community, credit = excluded.credit, fingerprint = excluded.fingerprint`,
  ).run(
    t.templateId, t.kind, t.title, t.notes, t.sourceKey,
    t.suggestedConditions ? JSON.stringify(t.suggestedConditions) : null,
    t.requestId, t.community ? 1 : 0, t.credit ?? "", t.fingerprint ?? "", now,
  );
}

export async function deleteCustomTemplatesByRequest(db: Db, requestId: string) {
  await db.prepare("DELETE FROM custom_templates WHERE request_id = ?").run(requestId);
}

export async function listCustomTemplates(db: Db): Promise<CustomTemplateRow[]> {
  const rows = await db.prepare("SELECT * FROM custom_templates ORDER BY created_at DESC").all() as Record<string, unknown>[];
  return rows.map((r) => ({
    templateId: r.template_id as string,
    kind: r.kind as string,
    title: r.title as string,
    notes: (r.notes as string) ?? "",
    sourceKey: (r.source_key as string | null) ?? null,
    suggestedConditions: r.suggested_conditions ? JSON.parse(r.suggested_conditions as string) : null,
    requestId: (r.request_id as string | null) ?? null,
    community: Number(r.community ?? 0) === 1,
    credit: (r.credit as string) ?? "",
    fingerprint: (r.fingerprint as string) ?? "",
    createdAt: r.created_at as number,
  }));
}

/** Safe fields for the public request board and status page. Never includes contact, wallet, or raw samples. */
export function publicTemplateRequest(r: TemplateRequestRow, detail = false) {
  const base = {
    id: r.id,
    kind: r.kind,
    title: r.title,
    status: r.status,
    upvotes: r.upvotes,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
  if (!detail) return base;
  const checks = r.autoChecks as { hostWarning?: string | null; sample?: { parsed?: boolean; urlMatch?: boolean; methodMatch?: boolean; fieldsMatch?: boolean; missingFields?: string[]; fingerprint?: string | null; fingerprintMatchesDeclared?: boolean; hasPersonalData?: boolean; error?: string } | null; publicFields?: { parsed?: boolean; fieldsMatch?: boolean; missingFields?: string[]; hasPersonalData?: boolean; error?: string } | null; uuidOk?: boolean; declaredFingerprint?: string } | null;
  return {
    ...base,
    description: r.description,
    sourceUrl: r.sourceUrl,
    exampleCondition: r.exampleCondition,
    projectName: r.projectName,
    ownerNote: r.ownerNote,
    templateId: r.templateId || null,
    httpMethod: r.httpMethod || null,
    fields: r.fields,
    testSteps: r.testSteps || null,
    fingerprint: r.fingerprint || null,
    autoChecks: checks
      ? {
          uuidOk: checks.uuidOk ?? true,
          hostWarning: checks.hostWarning ?? null,
          declaredFingerprint: checks.declaredFingerprint ?? r.fingerprint ?? null,
          sample: checks.sample
            ? {
                parsed: checks.sample.parsed,
                error: checks.sample.error,
                urlMatch: checks.sample.urlMatch,
                methodMatch: checks.sample.methodMatch,
                fieldsMatch: checks.sample.fieldsMatch,
                missingFields: checks.sample.missingFields ?? [],
                fingerprint: checks.sample.fingerprint ?? null,
                fingerprintMatchesDeclared: checks.sample.fingerprintMatchesDeclared,
                hasPersonalData: checks.sample.hasPersonalData ?? false,
              }
            : null,
          publicFields: checks.publicFields
            ? {
                parsed: checks.publicFields.parsed,
                error: checks.publicFields.error,
                fieldsMatch: checks.publicFields.fieldsMatch,
                missingFields: checks.publicFields.missingFields ?? [],
                hasPersonalData: checks.publicFields.hasPersonalData ?? false,
              }
            : null,
        }
      : null,
  };
}

export async function insertSybilBlock(
  db: Db,
  row: Omit<SybilBlockRow, "id"> & { id?: string },
): Promise<SybilBlockRow> {
  const id = row.id ?? `${row.campaignId}:${row.ruleIdx}:${row.attemptedWallet}:${row.accountHash}:${row.blockedAt}:${row.createdAt}`;
  await db.prepare(
    `INSERT INTO sybil_blocks (
      id, campaign_id, rule_idx, account_hash, attempted_wallet, existing_wallet, blocked_at, tx_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  ).run(id, row.campaignId, row.ruleIdx, row.accountHash, row.attemptedWallet, row.existingWallet, row.blockedAt, row.txHash ?? "", row.createdAt);
  const stored = await db.prepare("SELECT * FROM sybil_blocks WHERE id = ?").get(id) as Record<string, unknown>;
  return {
    id: stored.id as string,
    campaignId: stored.campaign_id as string,
    ruleIdx: stored.rule_idx as number,
    accountHash: stored.account_hash as string,
    attemptedWallet: stored.attempted_wallet as string,
    existingWallet: stored.existing_wallet as string,
    blockedAt: stored.blocked_at as SybilBlockSite,
    txHash: (stored.tx_hash as string) ?? "",
    createdAt: stored.created_at as number,
  };
}

export async function listSybilBlocks(db: Db, campaignId: string): Promise<SybilBlockRow[]> {
  const rows = await db.prepare("SELECT * FROM sybil_blocks WHERE campaign_id = ? ORDER BY created_at DESC").all(campaignId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: r.id as string,
    campaignId: r.campaign_id as string,
    ruleIdx: r.rule_idx as number,
    accountHash: r.account_hash as string,
    attemptedWallet: r.attempted_wallet as string,
    existingWallet: r.existing_wallet as string,
    blockedAt: r.blocked_at as SybilBlockSite,
    txHash: (r.tx_hash as string) ?? "",
    createdAt: r.created_at as number,
  }));
}

export async function recordVisit(db: Db, campaignId: string, visitorHash: string, now: number) {
  await db.prepare(
    `INSERT INTO campaign_visits (campaign_id, visitor_hash, first_at, last_at, hits) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(campaign_id, visitor_hash) DO UPDATE SET last_at = excluded.last_at, hits = campaign_visits.hits + 1`,
  ).run(campaignId, visitorHash, now, now);
}

export async function visitCounts(db: Db, campaignId: string): Promise<{ visitors: number; uniqueVisitors: number }> {
  const row = await db.prepare("SELECT COALESCE(SUM(hits), 0) AS hits, COUNT(*) AS uniques FROM campaign_visits WHERE campaign_id = ?").get(campaignId) as { hits: number; uniques: number };
  return { visitors: Number(row.hits), uniqueVisitors: Number(row.uniques) };
}

export async function recordProofStart(db: Db, campaignId: string, ruleIdx: number, wallet: string, now: number) {
  await db.prepare("INSERT INTO proof_starts (campaign_id, rule_idx, wallet, created_at) VALUES (?, ?, ?, ?)").run(campaignId, ruleIdx, wallet.toLowerCase(), now);
}

export async function countProofStarts(db: Db, campaignId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM proof_starts WHERE campaign_id = ?").get(campaignId) as { n: number };
  return Number(row.n);
}

function migrateAuth(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizers (
      wallet TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_nonces (
      nonce TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      domain TEXT NOT NULL,
      uri TEXT NOT NULL,
      chain_id INTEGER NOT NULL,
      issued_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_campaigns_owner ON campaigns(owner_wallet);
    CREATE INDEX IF NOT EXISTS ix_sessions_expires ON auth_sessions(expires_at);
  `);
}

export async function listCampaignsByOwner(db: Db, ownerWallet: string, opts: { includeTest?: boolean } = {}): Promise<CampaignRow[]> {
  const includeTest = opts.includeTest !== false;
  const wallet = ownerWallet.toLowerCase();
  const ids = (
    includeTest
      ? await db.prepare("SELECT id FROM campaigns WHERE owner_wallet = ? ORDER BY created_at DESC").all(wallet)
      : await db.prepare("SELECT id FROM campaigns WHERE owner_wallet = ? AND COALESCE(is_test, 0) = 0 ORDER BY created_at DESC").all(wallet)
  ) as { id: string }[];
  const out: CampaignRow[] = [];
  for (const r of ids) out.push((await getCampaign(db, r.id))!);
  return out;
}

export interface OrganizerRow { wallet: string; status: "active" | "suspended"; createdAt: number }

export async function getOrganizer(db: Db, wallet: string): Promise<OrganizerRow | null> {
  const r = await db.prepare("SELECT * FROM organizers WHERE wallet = ?").get(wallet.toLowerCase()) as Record<string, unknown> | undefined;
  if (!r) return null;
  return { wallet: r.wallet as string, status: r.status as OrganizerRow["status"], createdAt: r.created_at as number };
}

export async function upsertOrganizer(db: Db, wallet: string, now: number, status?: "active" | "suspended") {
  const w = wallet.toLowerCase();
  const cur = await getOrganizer(db, w);
  if (!cur) {
    await db.prepare("INSERT INTO organizers (wallet, status, created_at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO NOTHING").run(w, status ?? "active", now);
    return;
  }
  if (status && status !== cur.status) {
    await db.prepare("UPDATE organizers SET status = ? WHERE wallet = ?").run(status, w);
  }
}

export async function listOrganizers(db: Db): Promise<OrganizerRow[]> {
  const rows = await db.prepare("SELECT * FROM organizers ORDER BY created_at DESC").all() as Record<string, unknown>[];
  return rows.map((r) => ({ wallet: r.wallet as string, status: r.status as OrganizerRow["status"], createdAt: r.created_at as number }));
}

export async function insertNonce(db: Db, n: { nonce: string; address: string; domain: string; uri: string; chainId: number; issuedAt: string; expiresAt: number }) {
  await db.prepare(
    `INSERT INTO auth_nonces (nonce, address, domain, uri, chain_id, issued_at, expires_at, used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(n.nonce, n.address.toLowerCase(), n.domain, n.uri, n.chainId, n.issuedAt, n.expiresAt);
}

export async function consumeNonce(db: Db, nonce: string, address: string, now: number): Promise<"ok" | "missing" | "used" | "expired" | "mismatch"> {
  const claimed = await db
    .prepare("UPDATE auth_nonces SET used_at = ? WHERE nonce = ? AND used_at IS NULL AND expires_at > ? AND address = ?")
    .run(now, nonce, now, address.toLowerCase());
  if (claimed.changes === 1) return "ok";
  const row = await db.prepare("SELECT * FROM auth_nonces WHERE nonce = ?").get(nonce) as Record<string, unknown> | undefined;
  if (!row) return "missing";
  if (row.used_at != null) return "used";
  if ((row.expires_at as number) <= now) return "expired";
  return "mismatch";
}

export async function createSession(db: Db, id: string, wallet: string, expiresAt: number, now: number) {
  await db.prepare("INSERT INTO auth_sessions (id, wallet, expires_at, created_at) VALUES (?, ?, ?, ?)").run(id, wallet.toLowerCase(), expiresAt, now);
}

export async function getSession(db: Db, id: string): Promise<{ id: string; wallet: string; expiresAt: number; createdAt: number } | null> {
  const r = await db.prepare("SELECT * FROM auth_sessions WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return { id: r.id as string, wallet: r.wallet as string, expiresAt: r.expires_at as number, createdAt: r.created_at as number };
}

export async function deleteSession(db: Db, id: string) {
  await db.prepare("DELETE FROM auth_sessions WHERE id = ?").run(id);
}

export async function purgeExpiredAuth(db: Db, now: number) {
  const cutoff = now - 24 * 60 * 60 * 1000;
  await db.prepare("DELETE FROM auth_nonces WHERE expires_at <= ? OR (used_at IS NOT NULL AND used_at <= ?)").run(cutoff, cutoff);
  await db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
}
