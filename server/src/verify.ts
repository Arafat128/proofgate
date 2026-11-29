import { getAddress, isAddress, keccak256, toBytes } from "viem";
import type { CampaignRow, RuleRow } from "./db.js";
import { conditionsHashOf, fingerprintOf, valueHash } from "./fingerprint.js";
import type { PrimusService } from "./primus.js";
import type { PrimusAttestation } from "./types.js";
import { checkXFollowBinding, targetHandleOf } from "./x-follow.js";

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyResult {
  ok: boolean;
  checks: Check[];
  sourceId: string | null; // server-side anti-Sybil key (lowercase hex)
  sourceValue: string | null;
  fingerprint: string;
}

/** Same freshness/ms-vs-s rule as ProofGate.claim. */
export function attestationSeconds(ts: number): number {
  return ts > 1e11 ? Math.floor(ts / 1000) : ts;
}

export function parseData(data: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(data);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const asStr = (v: unknown): string | null =>
  v === undefined || v === null ? null : typeof v === "string" ? v : typeof v === "object" ? null : String(v);

/**
 * Off-chain pre-flight of everything ProofGate.claim checks on-chain, so users don't burn gas on
 * a claim that would revert — plus the attestor signature check via the Primus SDK.
 * Uncalibrated rules (no fingerprint yet) skip the shape checks and report them as not enforced.
 */
export function checkAttestation(args: {
  primus: PrimusService;
  campaign: CampaignRow;
  rule: RuleRow;
  wallet: string;
  att: PrimusAttestation;
  nowSeconds: number;
}): VerifyResult {
  const { primus, campaign, rule, wallet, att, nowSeconds } = args;
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

  let fingerprint = "0x";
  try {
    fingerprint = fingerprintOf(att);
  } catch {
    /* malformed attestation shape; handled below */
  }

  const shapeOk = !!att && typeof att.data === "string" && Array.isArray(att.signatures) && !!att.request && Array.isArray(att.reponseResolve);
  add("attestation shape", shapeOk);
  if (!shapeOk) return { ok: false, checks, sourceId: null, sourceValue: null, fingerprint };

  let sigOk = false;
  try {
    sigOk = primus.verifyAttestation(att);
  } catch {
    sigOk = false;
  }
  add("attestor signature (Primus SDK)", sigOk);

  add("recipient is claiming wallet", isAddress(att.recipient) && getAddress(att.recipient) === getAddress(wallet), att.recipient);

  const ts = attestationSeconds(att.timestamp);
  add("not from the future", ts <= nowSeconds + 300, `ts=${ts}`);
  add("fresh enough", nowSeconds <= ts + campaign.maxAgeSeconds, `age=${nowSeconds - ts}s, max=${campaign.maxAgeSeconds}s`);

  if (rule.fingerprint) add("template fingerprint", fingerprint.toLowerCase() === rule.fingerprint.toLowerCase(), fingerprint);
  else add("template fingerprint (not calibrated — not enforced)", true, fingerprint);

  if (rule.conditionsHash) {
    add("attConditions hash", conditionsHashOf(att.attConditions).toLowerCase() === rule.conditionsHash.toLowerCase());
  }

  const data = parseData(att.data);
  add("data is JSON object", !!data);

  if (rule.passKey) {
    const v = data ? asStr(data[rule.passKey]) : null;
    const expectedOk = rule.passValue === null || rule.passValue === undefined || (v !== null && valueHash(v) === valueHash(rule.passValue));
    // Never put the raw data value in the detail — it may be an account id or balance.
    add(`data.${rule.passKey} passes`, v !== null && expectedOk, v !== null ? "present" : "missing");
  }

  let sourceId: string | null = null;
  let sourceValue: string | null = null;
  if (rule.sourceKey) {
    sourceValue = data ? asStr(data[rule.sourceKey]) : null;
    const present = !!sourceValue;
    add(`source id (data.${rule.sourceKey}) present`, present);
    if (present) sourceId = keccak256(toBytes(`${campaign.id}|${rule.idx}|${sourceValue}`));
  }

  if (rule.kind === "x_follow") {
    const handle = targetHandleOf(rule);
    if (!handle) add("campaign target handle", false, "missing");
    else {
      for (const c of checkXFollowBinding(att, handle)) add(c.name, c.ok, c.detail);
    }
  }

  return { ok: checks.every((c) => c.ok), checks, sourceId, sourceValue, fingerprint };
}
