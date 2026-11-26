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
import { knownCalibration } from "./known-calibrations.js";
import { parseData } from "./verify.js";

const asStr = (v: unknown): string | null =>
  v === undefined || v === null ? null : typeof v === "string" ? v : typeof v === "object" ? null : String(v);

/** Fill source_id on already-verified submissions once a rule has a sourceKey. Skips conflicts. */
export function backfillSourceIds(db: Db, campaign: CampaignRow) {
  for (const rule of campaign.rules) {
    if (!rule.sourceKey) continue;
    for (const s of listSubmissions(db, campaign.id).filter((x) => x.ruleIdx === rule.idx && x.status === "verified")) {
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
      const owner = findSourceOwner(db, campaign.id, rule.idx, sourceId);
      if (owner && owner !== s.wallet) continue;
      setSubmissionSourceId(db, campaign.id, rule.idx, s.wallet, sourceId);
    }
  }
}

/** Apply pinned template calibrations to any still-uncalibrated rules, then backfill source ids. */
export function applyKnownCalibrations(db: Db) {
  for (const c of listCampaigns(db)) {
    let changed = false;
    for (const r of c.rules) {
      const k = knownCalibration(r.templateId);
      if (!k) continue;
      if (r.fingerprint && (k.sourceKey ? r.sourceKey : true)) continue;
      updateRuleCalibration(db, c.id, r.idx, {
        fingerprint: r.fingerprint ?? k.fingerprint,
        conditionsHash: r.conditionsHash ?? k.conditionsHash,
        sourceKey: r.sourceKey ?? k.sourceKey,
        passKey: r.passKey ?? k.passKey,
        passValue: r.passValue ?? k.passValue,
      });
      changed = true;
    }
    const latest = changed ? getCampaign(db, c.id) : c;
    if (latest) backfillSourceIds(db, latest);
  }
}
