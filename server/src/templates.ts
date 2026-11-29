import type { AttCondition, RuleKind } from "./types.js";

/**
 * Catalog of Primus DevHub templates relevant to ProofGate rules.
 * `confirmed` IDs were supplied by the project owner from the DevHub marketplace for this appId (26 Nov 2026).
 * `known` IDs appear in official primus-labs repos. `needed` = no template exists yet (custom template).
 *
 * IDs are public identifiers, not secrets. Template visibility to *your* appId must still be
 * confirmed in DevHub (private templates are only usable by their owner's project).
 */
export interface TemplateInfo {
  kind: RuleKind;
  title: string;
  status: "confirmed" | "known" | "needed" | "available";
  templateId?: string;
  source: string;
  dataItems?: string[];
  suggestedConditions?: AttCondition[][];
  sourceKey?: string; // data item to use for anti-Sybil
  notes: string;
}

export const TEMPLATE_CATALOG: TemplateInfo[] = [
  {
    kind: "binance_volume",
    title: "Binance Spot 30-Day Trade Volume",
    status: "confirmed",
    templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1ae",
    source: "DevHub marketplace (owner-confirmed)",
    notes:
      "Reveals the 30-day spot volume value. Data-item names unknown until the first real attestation — run it through the Debug panel, then calibrate. Use an attConditions threshold (e.g. > 1000) rather than revealing the number.",
  },
  {
    kind: "binance_volume",
    title: "Binance Spot 30-Day Volume > 100 USD",
    status: "confirmed",
    templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1af",
    source: "DevHub marketplace (owner-confirmed)",
    dataItems: ["spotVolume30d"],
    notes: "Calibrated from a real attestation (27 Nov 2026). Reveals data.spotVolume30d (path $.data.traderProgram.spotTrader.spotVolume30d) from GET /bapi/accounts/v1/private/vip/vip-portal/vip-fee/vip-programs-and-fees. The template still uses REVEAL_STRING of the volume number (not a boolean >$100). passKey=spotVolume30d is an existence check only — never pin a volume as passValue. Not a sourceKey; pair with Binance account ownership for anti-Sybil. Hashes in known-calibrations.ts.",
  },
  {
    kind: "binance_kyc",
    title: "Binance KYC Status",
    status: "confirmed",
    templateId: "9859330b-b94f-47a4-8f13-0ca56dabe273",
    source: "DevHub marketplace (owner-confirmed); also used in the official proof-of-kyc demo",
    notes: "Field carrying the KYC result is learned from the first real attestation (calibrate passKey/passValue).",
  },
  {
    kind: "binance_account",
    title: "Binance Account Ownership",
    status: "confirmed",
    templateId: "e790545d-eda1-4569-863f-2a6d280b5386",
    source: "DevHub marketplace (owner-confirmed); calibrated from a real attestation (27 Nov 2026)",
    dataItems: ["userId"],
    sourceKey: "userId",
    notes: "Reveals data.userId (parsePath $.data.userId) from GET /bapi/accounts/v1/private/account/get-user-base-info. sourceKey=userId; passKey=userId is an existence check only (do not pin a personal id as passValue). Fingerprint and conditions hash are pinned in known-calibrations.ts.",
  },
  {
    kind: "binance_spot_pnl",
    title: "Binance 30-Day Spot PnL Rate",
    status: "confirmed",
    templateId: "369e1db8-47c9-4dc6-85b5-037cd02d3383",
    source: "DevHub marketplace (owner-confirmed); primus-labs/zktls-demo cex-example",
    dataItems: ["spotPnlRate"],
    suggestedConditions: [[{ field: "spotPnlRate", op: ">", value: "0.1" }]],
    notes: "PnL %, not volume. Reveals no stable account id — pair with an account-ownership rule for anti-Sybil.",
  },
  {
    kind: "binance_account",
    title: "Binance account id + balances + deposit/withdraw history (4 requests)",
    status: "known",
    templateId: "62df67c2-2ef7-45ca-bf67-72bdce5dc54b",
    source: "primus-labs/zktls-demo zktls-zkvm-example",
    dataItems: ["userId", "tokenList", "depositList", "withdrawList"],
    sourceKey: "userId",
    notes: "Alternative anti-Sybil anchor (userId = $.data.userId). Multi-request: attConditions must be array-of-arrays; requests 2-3 need additionParams.",
  },
  {
    kind: "okx_volume",
    title: "OKX Spot 30-Day Volume",
    status: "confirmed",
    templateId: "ec4cabe8-1376-4ca6-946e-431e9d719d4b",
    source: "DevHub marketplace (owner-confirmed)",
    notes: "Data-item names learned from the first real attestation.",
  },
  {
    kind: "okx_kyc",
    title: "OKX KYC Status",
    status: "confirmed",
    templateId: "555d729f-074a-4030-a188-469cd5fd8115",
    source: "DevHub marketplace (owner-confirmed)",
    notes: "Calibrate passKey/passValue from the first real attestation.",
  },
  {
    kind: "okx_account",
    title: "OKX Account Ownership",
    status: "confirmed",
    templateId: "0369b051-89e9-4742-aa0a-c06384f3cfbb",
    source: "DevHub marketplace (owner-confirmed)",
    notes: "OKX anti-Sybil anchor; confirm the id field name on first attestation.",
  },
  {
    kind: "x_account",
    title: "X Account Ownership",
    status: "confirmed",
    templateId: "2e3160ae-8b1e-45e3-8c59-426366278b9d",
    source: "DevHub marketplace (owner-confirmed); calibrated from a real attestation (27 Nov 2026)",
    dataItems: ["screen_name"],
    sourceKey: "screen_name",
    notes: "Reveals screen_name (parsePath $.screen_name) from GET api.x.com/1.1/account/settings.json. sourceKey=screen_name; passKey=screen_name is an existence check only (do not pin a handle as passValue). Fingerprint and conditions hash are pinned in known-calibrations.ts.",
  },
  {
    kind: "x_followers_age",
    title: "X account age / follower count",
    status: "needed",
    source: "no template exists yet",
    notes: "Future custom template (capture with primus-labs/skills web-template-capture: followers_count, created_at). Not part of v1.",
  },
  {
    kind: "x_follow",
    title: "Follow an X account",
    status: "available",
    templateId: "a3e54876-7876-4ec5-a733-8f3594d6f582",
    source: "DevHub (Lab Master, private to this appId; Available) — see docs/templates.md (X follow template)",
    dataItems: ["following", "screen_name", "rest_id"],
    notes:
      "Single request: GET x.com/i/api/graphql/<queryId>/UserByScreenName with a dynamic query string. Data items are the TARGET account: following (relationship_perspectives.following), screen_name (core.screen_name), rest_id. Does not reveal the participant's own account — Follow campaigns automatically include X Account Ownership (sourceKey=screen_name) as the anti-Sybil anchor. Organizers enter any @handle; ProofGate sets STREQ following=true and STREQ core.screen_name=<handle>. The fingerprint includes the attested URL (so it differs per handle) and is calibrated per campaign. The proof is a snapshot — a follow can be undone later.",
  },
];

/** Built-in catalog plus templates the owner added from DevHub (or from a finished request). */
export function listAllTemplates(
  custom: {
    templateId: string;
    kind: string;
    title: string;
    notes: string;
    sourceKey: string | null;
    suggestedConditions: unknown;
    requestId: string | null;
    community?: boolean;
    credit?: string;
    fingerprint?: string;
  }[],
): TemplateInfo[] {
  const catalog = TEMPLATE_CATALOG.map((t) => ({ ...t }));
  const seen = new Set(catalog.map((t) => t.templateId).filter(Boolean) as string[]);
  const extras: TemplateInfo[] = [];
  for (const t of custom) {
    if (seen.has(t.templateId)) continue;
    seen.add(t.templateId);
    const credit = (t.credit ?? "").trim();
    const source = t.community
      ? (credit ? `Community template, submitted by ${credit}` : "Community template")
      : t.requestId
        ? "Added from a template request"
        : "Added by the owner";
    if (t.kind === "x_follow") {
      const i = catalog.findIndex((c) => c.kind === "x_follow");
      if (i >= 0) {
        catalog[i] = {
          ...catalog[i]!,
          status: "confirmed",
          templateId: t.templateId,
          source,
          sourceKey: t.sourceKey ?? catalog[i]!.sourceKey,
          notes: t.notes || catalog[i]!.notes,
        };
        continue;
      }
    }
    extras.push({
      kind: (t.kind as TemplateInfo["kind"]) || "custom",
      title: t.title,
      status: "confirmed",
      templateId: t.templateId,
      source,
      sourceKey: t.sourceKey ?? undefined,
      suggestedConditions: (t.suggestedConditions as TemplateInfo["suggestedConditions"]) ?? undefined,
      notes: t.notes || "Added so organizers can use this Primus template in a campaign.",
    });
  }
  return [...catalog, ...extras];
}
