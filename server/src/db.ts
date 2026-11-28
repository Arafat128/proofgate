import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AttCondition, RuleKind } from "./types.js";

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
  rules: RuleRow[];
}

export interface SubmissionRow {
  campaignId: string;
  ruleIdx: number;
  wallet: string; // lowercase
  sourceId: string | null; // keccak(campaignId, fingerprint?, value) off-chain mirror, lowercase hex
  status: "verified" | "rejected";
  reason: string | null;
  attestation: string; // JSON
  createdAt: number;
}

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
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
  return db;
}

function migrateCampaigns(db: DatabaseSync) {
  const cols = (db.prepare("PRAGMA table_info(campaigns)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("logo_url")) db.exec("ALTER TABLE campaigns ADD COLUMN logo_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("website_url")) db.exec("ALTER TABLE campaigns ADD COLUMN website_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("is_test")) db.exec("ALTER TABLE campaigns ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0");
}
export type Db = ReturnType<typeof openDb>;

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

export function insertCampaign(db: Db, c: Omit<CampaignRow, "createdAt" | "chainCampaignId" | "isTest"> & { isTest?: boolean }, now: number) {
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO campaigns (id, name, description, logo_url, website_url, max_age_seconds, start_time, end_time, is_test, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(c.id, c.name, c.description, c.logoUrl ?? "", c.websiteUrl ?? "", c.maxAgeSeconds, c.startTime, c.endTime, c.isTest ? 1 : 0, now);
    const ins = db.prepare(
      `INSERT INTO rules (campaign_id, idx, kind, label, template_id, att_conditions, addition_params,
         fingerprint, conditions_hash, pass_key, pass_value, source_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of c.rules) {
      ins.run(
        c.id, r.idx, r.kind, r.label, r.templateId,
        r.attConditions ? JSON.stringify(r.attConditions) : null,
        r.additionParams, r.fingerprint, r.conditionsHash, r.passKey, r.passValue, r.sourceKey,
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function getCampaign(db: Db, id: string): CampaignRow | null {
  const c = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!c) return null;
  const rules = (db.prepare("SELECT * FROM rules WHERE campaign_id = ? ORDER BY idx").all(id) as Record<string, unknown>[]).map(ruleFromRow);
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
    rules,
  };
}

export function listCampaigns(db: Db, opts: { includeTest?: boolean } = {}): CampaignRow[] {
  const includeTest = opts.includeTest !== false;
  const ids = (
    includeTest
      ? db.prepare("SELECT id FROM campaigns ORDER BY created_at DESC").all()
      : db.prepare("SELECT id FROM campaigns WHERE COALESCE(is_test, 0) = 0 ORDER BY created_at DESC").all()
  ) as { id: string }[];
  return ids.map((r) => getCampaign(db, r.id)!);
}


export function deleteCampaign(db: Db, id: string): boolean {
  if (!getCampaign(db, id)) return false;
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM submissions WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM rules WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM campaigns WHERE id = ?").run(id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return true;
}

export function setChainCampaignId(db: Db, id: string, chainId: number) {
  db.prepare("UPDATE campaigns SET chain_campaign_id = ? WHERE id = ?").run(chainId, id);
}

export function setMaxAgeSeconds(db: Db, id: string, maxAgeSeconds: number) {
  db.prepare("UPDATE campaigns SET max_age_seconds = ? WHERE id = ?").run(maxAgeSeconds, id);
}

export function setSchedule(db: Db, id: string, startTime: number, endTime: number) {
  db.prepare("UPDATE campaigns SET start_time = ?, end_time = ? WHERE id = ?").run(startTime, endTime, id);
}

export function setCampaignProfile(
  db: Db,
  id: string,
  v: { description?: string; logoUrl?: string; websiteUrl?: string },
) {
  const cur = getCampaign(db, id);
  if (!cur) return;
  db.prepare("UPDATE campaigns SET description = ?, logo_url = ?, website_url = ? WHERE id = ?").run(
    v.description ?? cur.description,
    v.logoUrl !== undefined ? v.logoUrl : cur.logoUrl,
    v.websiteUrl !== undefined ? v.websiteUrl : cur.websiteUrl,
    id,
  );
}

/** Campaign ids a wallet has submitted to, newest activity first. */
export function walletCampaignIds(db: Db, wallet: string): string[] {
  const rows = db.prepare(
    "SELECT campaign_id AS id, MAX(created_at) AS latest FROM submissions WHERE wallet = ? GROUP BY campaign_id ORDER BY latest DESC",
  ).all(wallet.toLowerCase()) as { id: string }[];
  return rows.map((r) => r.id);
}

export function updateRuleCalibration(
  db: Db,
  campaignId: string,
  idx: number,
  v: Pick<RuleRow, "fingerprint" | "conditionsHash" | "passKey" | "passValue" | "sourceKey">,
) {
  db.prepare(
    `UPDATE rules SET fingerprint = ?, conditions_hash = ?, pass_key = ?, pass_value = ?, source_key = ?
     WHERE campaign_id = ? AND idx = ?`,
  ).run(v.fingerprint, v.conditionsHash, v.passKey, v.passValue, v.sourceKey, campaignId, idx);
}

export function saveSubmission(db: Db, s: SubmissionRow) {
  db.prepare(
    `INSERT INTO submissions (campaign_id, rule_idx, wallet, source_id, status, reason, attestation, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(campaign_id, rule_idx, wallet) DO UPDATE SET
       source_id = excluded.source_id, status = excluded.status, reason = excluded.reason,
       attestation = excluded.attestation, created_at = excluded.created_at`,
  ).run(s.campaignId, s.ruleIdx, s.wallet, s.sourceId, s.status, s.reason, s.attestation, s.createdAt);
}

export function findSourceOwner(db: Db, campaignId: string, ruleIdx: number, sourceId: string): string | null {
  const r = db
    .prepare("SELECT wallet FROM submissions WHERE campaign_id = ? AND rule_idx = ? AND source_id = ? AND status = 'verified'")
    .get(campaignId, ruleIdx, sourceId) as { wallet: string } | undefined;
  return r?.wallet ?? null;
}

export function walletSubmissions(db: Db, campaignId: string, wallet: string): SubmissionRow[] {
  return (
    db.prepare("SELECT * FROM submissions WHERE campaign_id = ? AND wallet = ? ORDER BY rule_idx").all(campaignId, wallet.toLowerCase()) as Record<string, unknown>[]
  ).map(subFromRow);
}

export function verifiedSubmissions(db: Db, campaignId: string): SubmissionRow[] {
  return (
    db.prepare("SELECT * FROM submissions WHERE campaign_id = ? AND status = 'verified'").all(campaignId) as Record<string, unknown>[]
  ).map(subFromRow);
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
    createdAt: r.created_at as number,
  };
}

export function listSubmissions(db: Db, campaignId: string): SubmissionRow[] {
  return (
    db.prepare("SELECT * FROM submissions WHERE campaign_id = ? ORDER BY created_at ASC").all(campaignId) as Record<string, unknown>[]
  ).map(subFromRow);
}

export function setSubmissionSourceId(db: Db, campaignId: string, ruleIdx: number, wallet: string, sourceId: string) {
  db.prepare(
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
export function listParticipants(db: Db, campaignId: string, totalRules: number): Participant[] {
  const subs = listSubmissions(db, campaignId);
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

function upvoteCount(db: Db, id: string): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM template_request_votes WHERE request_id = ?").get(id) as { n: number };
  return Number(row.n);
}

export function insertTemplateRequest(
  db: Db,
  r: Omit<TemplateRequestRow, "ownerNote" | "upvotes" | "createdAt" | "updatedAt" | "testCampaignId" | "status"> & { status?: TemplateRequestStatus; templateId?: string; testCampaignId?: string },
  now: number,
): TemplateRequestRow {
  const kind = r.kind ?? "request";
  const status = r.status ?? (kind === "submission" ? "pending_review" : "new");
  db.prepare(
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
  return getTemplateRequest(db, r.id)!;
}

export function getTemplateRequest(db: Db, id: string): TemplateRequestRow | null {
  const r = db.prepare("SELECT * FROM template_requests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return requestFromRow(r, upvoteCount(db, id));
}

export function listTemplateRequests(
  db: Db,
  filter?: { status?: TemplateRequestStatus; kind?: TemplateRequestKind },
): TemplateRequestRow[] {
  let sql = "SELECT * FROM template_requests";
  const args: string[] = [];
  const where: string[] = [];
  if (filter?.status) { where.push("status = ?"); args.push(filter.status); }
  if (filter?.kind) { where.push("kind = ?"); args.push(filter.kind); }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += " ORDER BY created_at DESC";
  const rows = db.prepare(sql).all(...args) as Record<string, unknown>[];
  return rows.map((r) => requestFromRow(r, upvoteCount(db, r.id as string)));
}

export function listPublicTemplateRequests(db: Db): TemplateRequestRow[] {
  const rows = db.prepare("SELECT * FROM template_requests ORDER BY created_at DESC").all() as Record<string, unknown>[];
  const out = rows.map((r) => requestFromRow(r, upvoteCount(db, r.id as string)));
  out.sort((a, b) => b.upvotes - a.upvotes || b.createdAt - a.createdAt);
  return out;
}

export function countTemplateRequestsByStatus(db: Db, status: TemplateRequestStatus): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM template_requests WHERE status = ?").get(status) as { n: number };
  return Number(row.n);
}

export function updateTemplateRequest(
  db: Db,
  id: string,
  patch: { status?: TemplateRequestStatus; ownerNote?: string; templateId?: string; testCampaignId?: string },
  now: number,
): TemplateRequestRow | null {
  const cur = getTemplateRequest(db, id);
  if (!cur) return null;
  const status = patch.status ?? cur.status;
  const ownerNote = patch.ownerNote !== undefined ? patch.ownerNote : cur.ownerNote;
  const templateId = patch.templateId !== undefined ? patch.templateId : cur.templateId;
  const testCampaignId = patch.testCampaignId !== undefined ? patch.testCampaignId : cur.testCampaignId;
  db.prepare("UPDATE template_requests SET status = ?, owner_note = ?, template_id = ?, test_campaign_id = ?, updated_at = ? WHERE id = ?")
    .run(status, ownerNote, templateId, testCampaignId, now, id);
  return getTemplateRequest(db, id);
}

export function deleteTemplateRequest(db: Db, id: string): boolean {
  if (!getTemplateRequest(db, id)) return false;
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM template_request_votes WHERE request_id = ?").run(id);
    db.prepare("UPDATE custom_templates SET request_id = NULL WHERE request_id = ?").run(id);
    db.prepare("DELETE FROM template_requests WHERE id = ?").run(id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return true;
}

export function upvoteTemplateRequest(db: Db, id: string, voterKey: string, now: number): { upvotes: number } | "missing" | "duplicate" {
  if (!getTemplateRequest(db, id)) return "missing";
  try {
    db.prepare("INSERT INTO template_request_votes (request_id, voter_key, created_at) VALUES (?, ?, ?)").run(id, voterKey, now);
  } catch {
    return "duplicate";
  }
  return { upvotes: upvoteCount(db, id) };
}

export function upsertCustomTemplate(db: Db, t: Omit<CustomTemplateRow, "createdAt">, now: number) {
  db.prepare(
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

export function deleteCustomTemplatesByRequest(db: Db, requestId: string) {
  db.prepare("DELETE FROM custom_templates WHERE request_id = ?").run(requestId);
}

export function listCustomTemplates(db: Db): CustomTemplateRow[] {
  const rows = db.prepare("SELECT * FROM custom_templates ORDER BY created_at DESC").all() as Record<string, unknown>[];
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
