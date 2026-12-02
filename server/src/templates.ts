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
    source: "Available in Primus DevHub",
    notes:
      "Confirms 30-day spot trading volume. Prefer a minimum-volume condition rather than revealing the exact number.",
  },
  {
    kind: "binance_volume",
    title: "Binance Spot 30-Day Volume > 100 USD",
    status: "confirmed",
    templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1af",
    source: "Available in Primus DevHub",
    dataItems: ["spotVolume30d"],
    notes: "Confirms 30-day spot volume is present. Pair with Binance account ownership so the same person cannot claim with many wallets.",
  },
  {
    kind: "binance_kyc",
    title: "Binance KYC Status",
    status: "confirmed",
    templateId: "9859330b-b94f-47a4-8f13-0ca56dabe273",
    source: "Available in Primus DevHub",
    notes: "Confirms Binance identity verification status.",
  },
  {
    kind: "binance_account",
    title: "Binance Account Ownership",
    status: "confirmed",
    templateId: "e790545d-eda1-4569-863f-2a6d280b5386",
    source: "Available in Primus DevHub",
    dataItems: ["userId"],
    sourceKey: "userId",
    notes: "Confirms the participant owns a Binance account. Use this to keep one person from claiming with many wallets.",
  },
  {
    kind: "binance_spot_pnl",
    title: "Binance 30-Day Spot PnL Rate",
    status: "confirmed",
    templateId: "369e1db8-47c9-4dc6-85b5-037cd02d3383",
    source: "Available in Primus DevHub",
    dataItems: ["spotPnlRate"],
    suggestedConditions: [[{ field: "spotPnlRate", op: ">", value: "0.1" }]],
    notes: "Confirms 30-day spot profit-and-loss rate. Pair with Binance account ownership so the same person cannot claim with many wallets.",
  },
  {
    kind: "binance_account",
    title: "Binance account id + balances + deposit/withdraw history (4 requests)",
    status: "known",
    templateId: "62df67c2-2ef7-45ca-bf67-72bdce5dc54b",
    source: "Available in Primus DevHub",
    dataItems: ["userId", "tokenList", "depositList", "withdrawList"],
    sourceKey: "userId",
    notes: "Confirms a Binance account and related balances. Use this to keep one person from claiming with many wallets.",
  },
  {
    kind: "okx_volume",
    title: "OKX Spot 30-Day Volume",
    status: "confirmed",
    templateId: "ec4cabe8-1376-4ca6-946e-431e9d719d4b",
    source: "Available in Primus DevHub",
    notes: "Confirms 30-day OKX spot trading volume.",
  },
  {
    kind: "okx_kyc",
    title: "OKX KYC Status",
    status: "confirmed",
    templateId: "555d729f-074a-4030-a188-469cd5fd8115",
    source: "Available in Primus DevHub",
    notes: "Confirms OKX identity verification status.",
  },
  {
    kind: "okx_account",
    title: "OKX Account Ownership",
    status: "confirmed",
    templateId: "0369b051-89e9-4742-aa0a-c06384f3cfbb",
    source: "Available in Primus DevHub",
    notes: "Confirms the participant owns an OKX account. Use this to keep one person from claiming with many wallets.",
  },
  {
    kind: "x_account",
    title: "X Account Ownership",
    status: "confirmed",
    templateId: "2e3160ae-8b1e-45e3-8c59-426366278b9d",
    source: "Available in Primus DevHub",
    dataItems: ["screen_name"],
    sourceKey: "screen_name",
    notes: "Confirms the participant owns an X account. Use this to keep one person from claiming with many wallets.",
  },
  {
    kind: "x_followers_age",
    title: "X account age / follower count",
    status: "needed",
    source: "Not available yet",
    notes: "This check is not available yet.",
  },
  {
    kind: "x_follow",
    title: "Follow an X account",
    status: "available",
    templateId: "a3e54876-7876-4ec5-a733-8f3594d6f582",
    source: "Available in Primus DevHub",
    dataItems: ["following", "screen_name", "rest_id"],
    notes:
      "Confirms that the participant follows the required X account. A follow campaign also includes X account ownership so the same person cannot claim with many wallets. A follow can be undone later.",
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
