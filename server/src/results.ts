import { getAddress } from "viem";
import type { CampaignRow, SubmissionRow, SybilBlockRow } from "./db.js";
import type { Check } from "./verify.js";
import { parseData } from "./verify.js";
import { fingerprintOf } from "./fingerprint.js";
import { redactPersonal } from "./template-submit.js";

export type FailReason = "wrong_template" | "expired" | "condition_not_met" | "wrong_wallet" | "other";
export type ResultStatus = "qualified" | "onchain" | "failed" | "in_progress";

const PERSONAL_OR_SENSITIVE =
  /^(e-?mail|phone|mobile|tel|name|first_?name|last_?name|full_?name|display_?name|legal_?name|address|street|user_?id|userid|uid|account_?id|ip(_?address)?|wallet|ssn|passport|dob|birth(day|date)?|password|secret|token|authorization|cookie|session|volume|spot_?volume|spot_?volume30d|pnl|spot_?pnl|spot_?pnl_?rate|balance|amount|notional|kyc)$/i;

const HANDLE_KEYS = /^(screen_?name|user_?name|username|handle)$/i;

export function classifyFailReason(reason: string | null | undefined): FailReason {
  const text = (reason ?? "").toLowerCase();
  if (
    text.includes("template fingerprint") ||
    text.includes("matches this requirement") ||
    text.includes("template not allowed") ||
    text.includes("wrong template")
  ) return "wrong_template";
  if (
    text.includes("fresh enough") ||
    text.includes("proof is recent enough") ||
    text.includes("proof time is valid") ||
    text.includes("stale") ||
    text.includes("expired") ||
    text.includes("from the future")
  ) return "expired";
  if (
    text.includes("recipient") ||
    text.includes("claiming wallet") ||
    text.includes("proof is for this wallet") ||
    text.includes("wrong wallet") ||
    text.includes("wrong recipient")
  ) return "wrong_wallet";
  if (
    text.includes("passes") ||
    text.includes("the required result is present") ||
    text.includes("attconditions") ||
    text.includes("matches campaign conditions") ||
    text.includes("condition") ||
    text.includes("pass check") ||
    text.includes("data is json") ||
    text.includes("proof data is readable")
  ) {
    return "condition_not_met";
  }
  return "other";
}

export function isSybilReason(reason: string | null | undefined): boolean {
  const text = (reason ?? "").toLowerCase();
  return text.includes("another wallet") || text.includes("already linked") || text.includes("source account not used") || text.includes("source already claimed");
}

export function shortenHash(hash: string, left = 8, right = 6): string {
  const h = hash.startsWith("0x") ? hash : `0x${hash}`;
  if (h.length <= left + right + 2) return h;
  return `${h.slice(0, left + 2)}…${h.slice(-right)}`;
}

function walksRedact(value: unknown, path: string, warnings: string[], allowHandle: boolean): unknown {
  if (Array.isArray(value)) return value.map((item, i) => walksRedact(item, `${path}[${i}]`, warnings, allowHandle));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = path ? `${path}.${k}` : k;
      if (HANDLE_KEYS.test(k) && allowHandle) {
        out[k] = typeof v === "string" || typeof v === "number" ? v : walksRedact(v, next, warnings, allowHandle);
      } else if (PERSONAL_OR_SENSITIVE.test(k) || (HANDLE_KEYS.test(k) && !allowHandle)) {
        warnings.push(k);
        out[k] = "[redacted]";
      } else {
        out[k] = walksRedact(v, next, warnings, allowHandle);
      }
    }
    return out;
  }
  return value;
}

/** Public fields of an attestation with personal / financial values removed. Signatures are dropped. */
export function redactAttestationForResults(attJson: string, opts: { allowHandle?: boolean } = {}): {
  attestation: Record<string, unknown> | null;
  publicFields: unknown;
  warnings: string[];
} {
  let att: Record<string, unknown>;
  try {
    att = JSON.parse(attJson) as Record<string, unknown>;
  } catch {
    return { attestation: null, publicFields: null, warnings: [] };
  }
  const warnings: string[] = [];
  let data: unknown = att.data;
  if (typeof data === "string") {
    const parsed = parseData(data);
    data = parsed ?? data;
  }
  let value: unknown = data ?? null;
  if (!opts.allowHandle) {
    const base = redactPersonal(value);
    value = base.value;
    warnings.push(...base.warnings);
  }
  const publicFields = walksRedact(value, "", warnings, !!opts.allowHandle);
  const request = att.request && typeof att.request === "object" ? (att.request as Record<string, unknown>) : {};
  return {
    attestation: {
      request: { url: request.url ?? "", method: request.method ?? "", header: "{}", body: "" },
      reponseResolve: att.reponseResolve ?? [],
      attConditions: att.attConditions,
      data: publicFields,
      timestamp: att.timestamp,
      attestors: Array.isArray(att.attestors)
        ? (att.attestors as { attestorAddr?: string; url?: string }[]).map((a) => ({ attestorAddr: a.attestorAddr, url: a.url }))
        : [],
    },
    publicFields,
    warnings: [...new Set(warnings)],
  };
}

export function extractPublicHandle(attJson: string, allow: boolean): string | null {
  if (!allow) return null;
  let data: Record<string, unknown> | null = null;
  try {
    const att = JSON.parse(attJson) as { data?: unknown };
    data = typeof att.data === "string" ? parseData(att.data) : att.data && typeof att.data === "object" ? (att.data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
  if (!data) return null;
  for (const [k, v] of Object.entries(data)) {
    if (HANDLE_KEYS.test(k) && (typeof v === "string" || typeof v === "number")) {
      const s = String(v).replace(/^@/, "").trim();
      if (s && s.length <= 40) return s;
    }
  }
  return null;
}

export function attestorOf(attJson: string): string | null {
  try {
    const att = JSON.parse(attJson) as { attestors?: { attestorAddr?: string }[] };
    const addr = att.attestors?.[0]?.attestorAddr;
    return addr && typeof addr === "string" ? addr : null;
  } catch {
    return null;
  }
}

export function fingerprintFromStored(attJson: string): string | null {
  try {
    const att = JSON.parse(attJson) as Parameters<typeof fingerprintOf>[0];
    if (!att?.request || !att.reponseResolve) return null;
    return fingerprintOf(att);
  } catch {
    return null;
  }
}

export function campaignProvesHandle(c: CampaignRow): boolean {
  return c.rules.some((r) => {
    if (r.kind === "x_account" || r.kind === "x_followers_age" || r.kind === "x_follow") return true;
    const keys = [r.sourceKey, r.passKey].filter(Boolean).join(" ");
    return HANDLE_KEYS.test(keys);
  });
}

export interface RuleResult {
  idx: number;
  label: string;
  status: "verified" | "rejected" | "none";
  at: number | null;
  reason: string | null;
  failReason: FailReason | null;
  templateId: string;
  fingerprint: string | null;
  attestor: string | null;
  accountHash: string | null;
}

export interface ParticipantResult {
  wallet: string;
  status: ResultStatus;
  rulesProven: number;
  totalRules: number;
  proofTime: number;
  txHash: string | null;
  accountHash: string | null;
  publicHandle: string | null;
  rules: RuleResult[];
}

export interface SignupPoint {
  day: string;
  signups: number;
}

export interface ResultsSummary {
  visitors: number;
  uniqueVisitors: number;
  proofsStarted: number;
  passed: number;
  failed: number;
  failedByReason: Record<FailReason, number>;
  savedOnChain: number;
  sybilBlocked: number;
  signupsOverTime: SignupPoint[];
  hasSybilRule: boolean;
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildParticipantResults(
  c: CampaignRow,
  subs: SubmissionRow[],
  onChain: Set<string>,
): ParticipantResult[] {
  const allowHandle = c.showPublicHandle && campaignProvesHandle(c);
  const byWallet = new Map<string, SubmissionRow[]>();
  for (const s of subs) {
    const arr = byWallet.get(s.wallet) ?? [];
    arr.push(s);
    byWallet.set(s.wallet, arr);
  }
  const out: ParticipantResult[] = [];
  for (const [wallet, rows] of byWallet) {
    const latest = rows.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    const verified = rows.filter((r) => r.status === "verified");
    const verifiedIdx = new Set(verified.map((r) => r.ruleIdx));
    const failedRows = rows.filter((r) => r.status === "rejected" && !isSybilReason(r.reason));
    const onlySybil = verifiedIdx.size === 0 && rows.every((r) => r.status === "rejected" && isSybilReason(r.reason));
    if (onlySybil) continue;
    const anyFailed = failedRows.length > 0 && verifiedIdx.size < c.rules.length;
    const saved = onChain.has(wallet.toLowerCase()) || onChain.has(getAddress(wallet).toLowerCase());
    let status: ResultStatus;
    if (saved) status = "onchain";
    else if (c.rules.length > 0 && verifiedIdx.size >= c.rules.length) status = "qualified";
    else if (anyFailed) status = "failed";
    else status = "in_progress";

    const hashes = verified.map((r) => r.sourceId).filter((h): h is string => !!h);
    const tx = verified.map((r) => r.txHash).find((h) => h) || rows.map((r) => r.txHash).find((h) => h) || "";
    // The follow proof reveals the account being followed, not the participant, so it never supplies the public handle.
    const followIdx = new Set(c.rules.filter((r) => r.kind === "x_follow").map((r) => r.idx));
    const handleRows = [...rows].filter((r) => !followIdx.has(r.ruleIdx)).sort((a, b) => a.ruleIdx - b.ruleIdx);
    const handleSub = allowHandle ? (handleRows.find((r) => r.status === "verified") ?? handleRows[0] ?? null) : null;
    const rules: RuleResult[] = c.rules.map((rule) => {
      const s = rows.filter((r) => r.ruleIdx === rule.idx).sort((a, b) => b.createdAt - a.createdAt)[0];
      return {
        idx: rule.idx,
        label: rule.label,
        status: s?.status ?? "none",
        at: s ? s.createdAt : null,
        reason: s?.reason ?? null,
        failReason: s?.status === "rejected" && !isSybilReason(s.reason) ? classifyFailReason(s.reason) : s?.status === "rejected" ? "other" : null,
        templateId: rule.templateId,
        fingerprint: (s && fingerprintFromStored(s.attestation)) || rule.fingerprint,
        attestor: s ? attestorOf(s.attestation) : null,
        accountHash: s?.sourceId ?? null,
      };
    });
    out.push({
      wallet,
      status,
      rulesProven: verifiedIdx.size,
      totalRules: c.rules.length,
      proofTime: latest.createdAt,
      txHash: tx || null,
      accountHash: hashes[0] ?? null,
      publicHandle: handleSub ? extractPublicHandle(handleSub.attestation, allowHandle) : null,
      rules,
    });
  }
  out.sort((a, b) => b.proofTime - a.proofTime);
  return out;
}

export function buildResultsSummary(
  c: CampaignRow,
  participants: ParticipantResult[],
  opts: { visitors: number; uniqueVisitors: number; proofsStarted: number; sybilBlocked: number },
): ResultsSummary {
  const failedByReason: Record<FailReason, number> = {
    wrong_template: 0,
    expired: 0,
    condition_not_met: 0,
    wrong_wallet: 0,
    other: 0,
  };
  let passed = 0;
  let failed = 0;
  let savedOnChain = 0;
  const dayMap = new Map<string, number>();
  for (const p of participants) {
    if (p.status === "onchain") {
      savedOnChain++;
      passed++;
    } else if (p.status === "qualified") {
      passed++;
    } else if (p.status === "failed") {
      failed++;
      const reasons = p.rules.filter((r) => r.status === "rejected" && r.failReason).map((r) => r.failReason!) ;
      const first = reasons[0] ?? "other";
      failedByReason[first]++;
    }
    if (p.status === "qualified" || p.status === "onchain") {
      const day = dayKey(p.proofTime);
      dayMap.set(day, (dayMap.get(day) ?? 0) + 1);
    }
  }
  const signupsOverTime = [...dayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, signups]) => ({ day, signups }));
  return {
    visitors: opts.visitors,
    uniqueVisitors: opts.uniqueVisitors,
    proofsStarted: opts.proofsStarted,
    passed,
    failed,
    failedByReason,
    savedOnChain,
    sybilBlocked: opts.sybilBlocked,
    signupsOverTime,
    hasSybilRule: c.rules.some((r) => !!r.sourceKey),
  };
}

export function publicSybilLog(rows: SybilBlockRow[]) {
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt,
    ruleIdx: r.ruleIdx,
    attemptedWallet: r.attemptedWallet,
    existingWallet: r.existingWallet,
    accountHash: r.accountHash,
    accountHashShort: shortenHash(r.accountHash),
    blockedAt: r.blockedAt,
    txHash: r.txHash || null,
  }));
}

export function resultsCsv(participants: ParticipantResult[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = "wallet,status,rules_passed,proof_time,tx_hash,account_hash";
  const lines = participants.map((p) =>
    [
      esc(p.wallet),
      esc(p.status),
      `${p.rulesProven}/${p.totalRules}`,
      esc(new Date(p.proofTime).toISOString()),
      esc(p.txHash ?? ""),
      esc(p.accountHash ?? ""),
    ].join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}

export function asChecks(raw: unknown): Check[] {
  return Array.isArray(raw) ? (raw as Check[]) : [];
}
