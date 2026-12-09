import { keccak256, toBytes } from "viem";
import {
  findSourceOwner,
  getCampaign,
  listCampaigns,
  listSubmissions,
  setSubmissionSourceId,
  updateRuleCalibration,
  type CampaignRow,
  type Db,
} from "./db.js";
import { conditionsHashOf, fingerprintOf } from "./fingerprint.js";
import { knownCalibration } from "./known-calibrations.js";
import { parseData } from "./verify.js";

const asStr = (v: unknown): string | null =>
  v === undefined || v === null ? null : typeof v === "string" ? v : typeof v === "object" ? null : String(v);

/** Fill source_id on already-verified submissions once a rule has a sourceKey. Skips conflicts. */
export async function backfillSourceIds(db: Db, campaign: CampaignRow) {
  for (const rule of campaign.rules) {
    if (!rule.sourceKey) continue;
    for (const s of (await listSubmissions(db, campaign.id)).filter((x) => x.ruleIdx === rule.idx && x.status === "verified")) {
      if (s.sourceId) continue;
      let dataObj: unknown;
      try {
        dataObj = JSON.parse(s.attestation);
      } catch {
        continue;
      }
      const att = dataObj as { data?: string };
      const data = typeof att.data === "string" ? parseData(att.data) : null;
      const sourceValue = data ? asStr(data[rule.sourceKey]) : null;
      if (!sourceValue) continue;
      const sourceId = keccak256(toBytes(`${campaign.id}|${rule.idx}|${sourceValue}`));
      const owner = await findSourceOwner(db, campaign.id, rule.idx, sourceId);
      if (owner && owner !== s.wallet) continue;
      await setSubmissionSourceId(db, campaign.id, rule.idx, s.wallet, sourceId);
    }
  }
}

/** Apply pinned template calibrations to any still-uncalibrated rules, then backfill source ids. */
export async function applyKnownCalibrations(db: Db) {
  for (const c of await listCampaigns(db)) {
    let changed = false;
    for (const r of c.rules) {
      const k = knownCalibration(r.templateId);
      if (!k) continue;
      if (r.fingerprint && (k.sourceKey ? r.sourceKey : true)) continue;
      await updateRuleCalibration(db, c.id, r.idx, {
        fingerprint: r.fingerprint ?? k.fingerprint,
        conditionsHash: r.conditionsHash ?? k.conditionsHash,
        sourceKey: r.sourceKey ?? k.sourceKey,
        passKey: r.passKey ?? k.passKey,
        passValue: r.passValue ?? k.passValue,
      });
      changed = true;
    }
    const latest = changed ? await getCampaign(db, c.id) : c;
    if (latest) await backfillSourceIds(db, latest);
  }
  await calibrateUnpinnedRulesFromSubmissions(db);
}

/** Pin a rule's fingerprint from one already-verified attestation. Does not overwrite an existing pin, and never copies personal data values. */
export async function pinFingerprintFromAttestation(db: Db, campaignId: string, ruleIdx: number, attestationJson: string): Promise<boolean> {
  const c = await getCampaign(db, campaignId);
  const rule = c?.rules.find((r) => r.idx === ruleIdx);
  if (!c || !rule || rule.fingerprint) return false;
  let att: { attConditions?: string };
  try {
    att = JSON.parse(attestationJson) as { attConditions?: string };
  } catch {
    return false;
  }
  let fingerprint: string;
  try {
    fingerprint = fingerprintOf(att as never);
  } catch {
    return false;
  }
  if (!fingerprint || fingerprint === "0x") return false;
  let conditionsHash = rule.conditionsHash ?? null;
  if (!conditionsHash && typeof att.attConditions === "string") {
    try { conditionsHash = conditionsHashOf(att.attConditions); } catch { /* keep null */ }
  }
  await updateRuleCalibration(db, campaignId, ruleIdx, {
    fingerprint,
    conditionsHash,
    passKey: rule.passKey ?? null,
    passValue: rule.passValue ?? null,
    sourceKey: rule.sourceKey ?? null,
  });
  const updated = await getCampaign(db, campaignId);
  if (updated) await backfillSourceIds(db, updated);
  return true;
}

/** After a restart, pin any still-uncalibrated rules that already have a verified proof. */
export async function calibrateUnpinnedRulesFromSubmissions(db: Db) {
  for (const c of await listCampaigns(db)) {
    for (const r of c.rules) {
      if (r.fingerprint) continue;
      const subs = (await listSubmissions(db, c.id))
        .filter((s) => s.ruleIdx === r.idx && s.status === "verified" && s.attestation)
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const s of subs) {
        if (await pinFingerprintFromAttestation(db, c.id, r.idx, s.attestation)) break;
      }
    }
  }
}
