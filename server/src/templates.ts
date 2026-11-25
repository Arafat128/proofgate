import type { AttCondition, RuleKind } from "./types.js";

/**
 * Catalog of Primus DevHub templates relevant to ProofGate rules.
 * Only IDs that appear in official primus-labs repos are listed as `known`. Everything else is
 * `needed` — the project owner must find/create it in https://dev.primuslabs.xyz (marketplace or
 * template capture) and paste its UUID when creating a rule.
 *
 * IDs are public identifiers, not secrets. Template visibility to *your* appId must still be
 * confirmed in DevHub (private templates are only usable by their owner's project).
 */
export interface TemplateInfo {
  kind: RuleKind;
  title: string;
  status: "known" | "needed";
  templateId?: string;
  source: string;
  dataItems?: string[];
  suggestedConditions?: AttCondition[][];
  sourceKey?: string; // data item to use for anti-Sybil
  notes: string;
}

export const TEMPLATE_CATALOG: TemplateInfo[] = [
  {
    kind: "binance_spot_pnl",
    title: "Binance spot PnL rate (current month)",
    status: "known",
    templateId: "369e1db8-47c9-4dc6-85b5-037cd02d3383",
    source: "primus-labs/zktls-demo cex-example/src/App.jsx (also DVC-mode-example)",
    dataItems: ["spotPnlRate"],
    suggestedConditions: [[{ field: "spotPnlRate", op: ">", value: "0.1" }]],
    notes:
      "Data item spotPnlRate = $.data.cumulativeCurrMonth.spotPnlRate. This is PnL %, NOT trading volume, and the official demo labels it '30-Day'. Reveals no stable account id, so it cannot be the anti-Sybil rule on its own — pair it with a rule that exposes userId.",
  },
  {
    kind: "binance_account",
    title: "Binance account id + balances + deposit/withdraw history (4 requests)",
    status: "known",
    templateId: "62df67c2-2ef7-45ca-bf67-72bdce5dc54b",
    source: "primus-labs/zktls-demo zktls-zkvm-example (README + src/testprimus.js)",
    dataItems: ["userId", "tokenList", "depositList", "withdrawList"],
    sourceKey: "userId",
    notes:
      "Best anti-Sybil anchor for Binance: reveals userId ($.data.userId). Multi-request template, so attConditions must be an array of arrays (one inner array per request). Requests 2 and 3 are paginated and need setAdditionParams (window + page) — see the official README; not needed if you only use userId.",
  },
  {
    kind: "x_account",
    title: "X (Twitter) account ownership",
    status: "known",
    templateId: "2e3160ae-8b1e-45e3-8c59-426366278b9d",
    source: "primus-labs/zktls-demo network-sdk-example/src/primus.ts ('x Account Ownership') and test-example",
    dataItems: [],
    notes:
      "Proves you control an X account. The data item names are not in any repo — open the template in DevHub to read them (likely screen_name / id) and use that as sourceKey. Account age and follower count are NOT known to exist as a template: they need a custom template.",
  },
  {
    kind: "binance_volume",
    title: "Binance 30-day spot trading volume",
    status: "needed",
    source: "no template ID in any official repo",
    notes:
      "Search the DevHub marketplace for a Binance trading-volume / fee-tier template first (BNB-ZKID-SDK-Demo advertises a 'binance_spot_trade_kyc' property, i.e. Primus has built something like it, but no template UUID is public). Otherwise capture one with primus-labs/skills web-template-capture (target: 30d trade volume).",
  },
  {
    kind: "binance_kyc",
    title: "Binance KYC status",
    status: "known",
    templateId: "9859330b-b94f-47a4-8f13-0ca56dabe273",
    source:
      "github.com/xiafubiao/proof-of-kyc src/App.jsx (the Binance-KYC demo linked from primus-labs/zktls-tutorial README); used there via the Network SDK on Base Sepolia",
    dataItems: [],
    notes:
      "Data item names are not in the repo — open the template in DevHub. Confirm it works with the enterprise appId flow (zktls-js-sdk) and which field carries the KYC result. May not expose a stable account id; if not, pair with the 62df67c2 account template for anti-Sybil.",
  },
  {
    kind: "okx_account",
    title: "OKX account / trade history + KYC",
    status: "needed",
    source: "BNB-ZKID-SDK-Demo lists 'okx_trade_kyc'; no template ID public",
    notes: "Search DevHub marketplace. The official OKX *core-sdk* example proves only a public instruments endpoint, which says nothing about the user.",
  },
  {
    kind: "x_account",
    title: "X account age / follower count",
    status: "needed",
    source: "none found",
    notes: "No known template. Capture with web-template-capture (e.g. the viewer/profile GraphQL response: followers_count, created_at) and publish to DevHub.",
  },
];
