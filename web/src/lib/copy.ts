import type { Rule, TemplateInfo } from "./api";

export const PRIMUS_STORE =
  "https://chromewebstore.google.com/detail/primus/oeiomhmbaapihbilkfkhmlajkeegnjhe";
export const METAMASK_DOWNLOAD = "https://metamask.io/download";

export const PRIVACY_LINE =
  "We only learn a yes or no for each requirement. We never see your password, and we don’t see your balance.";

export interface RulePreset {
  id: string;
  kind: string;
  templateId: string;
  title: string;
  blurb: string;
  /** Optional simple input shown on the organizer form. */
  threshold?: { kind: "usd" | "percent"; hint: string; defaultValue?: string };
  /** When set, the organizer types an X handle to follow. */
  handle?: { hint: string };
}

/** Human-readable rule choices for organizers. IDs match confirmed DevHub templates. */
export const RULE_PRESETS: RulePreset[] = [
  {
    id: "binance_account",
    kind: "binance_account",
    templateId: "e790545d-eda1-4569-863f-2a6d280b5386",
    title: "Has a Binance account",
    blurb: "Prove they own a Binance account. We only see that the account is theirs.",
  },
  {
    id: "binance_volume_100",
    kind: "binance_volume",
    templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1af",
    title: "Traded over $100 on Binance this month",
    blurb: "Prove they traded more than $100 on Binance in the last 30 days. We only see yes or no.",
  },
  {
    id: "binance_volume",
    kind: "binance_volume",
    templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1ae",
    title: "Traded on Binance this month",
    blurb: "Prove recent Binance trading. Add a dollar minimum if you like — we’ll show that to people joining.",
    threshold: { kind: "usd", hint: "Minimum amount (USD)", defaultValue: "1000" },
  },
  {
    id: "binance_kyc",
    kind: "binance_kyc",
    templateId: "9859330b-b94f-47a4-8f13-0ca56dabe273",
    title: "Verified identity on Binance",
    blurb: "Prove they’ve completed Binance identity checks. We only see that they passed.",
  },
  {
    id: "binance_pnl",
    kind: "binance_spot_pnl",
    templateId: "369e1db8-47c9-4dc6-85b5-037cd02d3383",
    title: "Made a profit on Binance this month",
    blurb: "Prove their recent Binance profit rate is above a minimum. We only see yes or no.",
    threshold: { kind: "percent", hint: "Minimum profit (for example 10 means 10%)", defaultValue: "10" },
  },
  {
    id: "okx_account",
    kind: "okx_account",
    templateId: "0369b051-89e9-4742-aa0a-c06384f3cfbb",
    title: "Has an OKX account",
    blurb: "Prove they own an OKX account. We only see that the account is theirs.",
  },
  {
    id: "okx_volume",
    kind: "okx_volume",
    templateId: "ec4cabe8-1376-4ca6-946e-431e9d719d4b",
    title: "Traded on OKX this month",
    blurb: "Prove recent OKX trading. We only see yes or no, never the exact amount.",
  },
  {
    id: "okx_kyc",
    kind: "okx_kyc",
    templateId: "555d729f-074a-4030-a188-469cd5fd8115",
    title: "Verified identity on OKX",
    blurb: "Prove they’ve completed OKX identity checks. We only see that they passed.",
  },
  {
    id: "x_account",
    kind: "x_account",
    templateId: "2e3160ae-8b1e-45e3-8c59-426366278b9d",
    title: "Has an X account",
    blurb: "Prove they own an X (Twitter) account. We only see that the account is theirs.",
  },
  {
    id: "x_follow",
    kind: "x_follow",
    templateId: "a3e54876-7876-4ec5-a733-8f3594d6f582",
    title: "Follow an X account",
    blurb: "People prove they follow a handle you choose. We only see yes or no. Participants also prove which X account is theirs, so one X account = one wallet.",
    handle: { hint: "X handle to follow" },
  },
];

const BY_TEMPLATE = new Map(RULE_PRESETS.map((p) => [p.templateId, p]));

export function targetHandleFromRule(rule: Pick<Rule, "kind" | "label" | "additionParams">): string | null {
  if (rule.additionParams) {
    try {
      const o = JSON.parse(rule.additionParams) as { targetHandle?: unknown };
      if (typeof o.targetHandle === "string" && /^[A-Za-z0-9_]{1,15}$/.test(o.targetHandle)) return o.targetHandle;
    } catch { /* ignore */ }
  }
  const m = (rule.label ?? "").match(/Follow @([A-Za-z0-9_]{1,15}) on X/i);
  return m?.[1] ?? null;
}

export function explainRule(rule: Pick<Rule, "kind" | "label" | "templateId" | "additionParams">): { title: string; blurb: string } {
  if (rule.kind === "x_follow") {
    const h = targetHandleFromRule(rule);
    const at = h ? `@${h}` : "the account";
    const path = h ? `x.com/${h}` : "the account’s X profile";
    return {
      title: rule.label || (h ? `Follow ${at} on X` : "Follow an X account"),
      blurb: `Open ${path} in this browser while logged into X, then press Verify. We’ll check that you follow ${at}. This is a snapshot at the time of the proof — unfollowing later doesn’t automatically remove you.`,
    };
  }
  const preset = BY_TEMPLATE.get(rule.templateId);
  if (preset) {
    // If the organizer customized the label (e.g. a dollar amount), prefer that as the title.
    const title = rule.label && rule.label !== preset.title ? rule.label : preset.title;
    return { title, blurb: preset.blurb };
  }
  return {
    title: rule.label,
    blurb: "Prove this requirement from your own account. We only see yes or no — never your password or balance.",
  };
}

export function explainTemplate(t: TemplateInfo): { title: string; blurb: string } {
  const preset = t.templateId ? BY_TEMPLATE.get(t.templateId) : undefined;
  if (preset) return { title: preset.title, blurb: preset.blurb };
  return { title: t.title, blurb: t.notes };
}

export type ErrorAction = "extension" | "wallet" | "login" | "retry";

export interface FriendlyError {
  title: string;
  detail: string;
  action?: ErrorAction;
}

const CODE_HELP: Record<string, FriendlyError> = {
  "00004": {
    title: "Check cancelled",
    detail: "You closed the check before it finished. That’s okay — press the button to try again when you’re ready.",
    action: "retry",
  },
  "00006": {
    title: "Install the Primus extension",
    detail:
      "This check runs in your browser with a free extension called Primus. Install it, then come back here.",
    action: "extension",
  },
  "00013": {
    title: "Please log in and try again",
    detail: "We couldn’t see a signed-in account. Log in on the page that opened, then start the check again.",
    action: "login",
  },
  "00104": {
    title: "Didn't qualify",
    detail: "Your account is real, but it doesn’t meet this requirement yet. You can try again later if that changes.",
  },
  "00012": {
    title: "This check isn’t available right now",
    detail: "Something is misconfigured on our side. Please let the organizer know.",
    action: "retry",
  },
  "30001:401": {
    title: "Please log in again",
    detail: "Your session expired. Log in on the page that opens, then try again.",
    action: "login",
  },
};

function codeFrom(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as { code?: string; message?: string; body?: { error?: string } };
  if (typeof e.code === "string" && e.code) return e.code;
  const msg = `${e.message ?? ""} ${e.body?.error ?? ""}`;
  const m = msg.match(/\b(\d{5}(?::\d{3})?|-?\d{7})\b/);
  return m?.[1];
}

export function friendlyError(err: unknown): FriendlyError {
  const code = codeFrom(err);
  if (code && CODE_HELP[code]) return CODE_HELP[code];
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const lower = msg.toLowerCase();
  if (lower.includes("extension") || code === "00006") return CODE_HELP["00006"]!;
  if (lower.includes("cancelled") || lower.includes("canceled")) return CODE_HELP["00004"]!;
  if (lower.includes("login") || lower.includes("session expired")) return CODE_HELP["00013"]!;
  if (lower.includes("failed to fetch") || lower.includes("network") || lower.includes("unreachable")) {
    return {
      title: "We couldn’t reach the server",
      detail: "Check your internet connection, then refresh the page and try again.",
      action: "retry",
    };
  }
  return {
    title: "Something went wrong",
    detail: "Please try again. If it keeps happening, refresh the page or come back in a few minutes.",
    action: "retry",
  };
}

/** User-facing requirement status. Internal phase names stay in code only. */
export function statusLabel(phase: string): { text: string; tone: "idle" | "wait" | "ok" | "bad" } {
  switch (phase) {
    case "verified":
      return { text: "Verified ✓", tone: "ok" };
    case "rejected":
      return { text: "Didn't qualify", tone: "bad" };
    case "proving":
      return { text: "Waiting for you to log in", tone: "wait" };
    case "signing":
    case "submitting":
      return { text: "Checking…", tone: "wait" };
    case "error":
      return { text: "Needs attention", tone: "bad" };
    default:
      return { text: "Not started", tone: "idle" };
  }
}

export function shortenAddress(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

/** Plain-language reason for a failed requirement. Never include raw check details (may hold personal data). */
export function explainFailure(reason?: string | null, checkNames?: string[]): string {
  const text = `${reason ?? ""} ${(checkNames ?? []).join(" ")}`.toLowerCase();
  if (text.includes("another wallet") || text.includes("source account")) {
    return "This login was already used with a different wallet on this campaign.";
  }
  if (text.includes("fresh") || text.includes("stale") || text.includes("age=")) {
    return "This confirmation has expired. Please verify again.";
  }
  if (text.includes("following is true") || text.includes("data.following") || text.includes("is following the required")) {
    return "Your account is real, but it doesn’t follow the required X account yet.";
  }
  if (text.includes("target handle") || text.includes("request url target") || text.includes("follows the required account") || text.includes("proof is for the required account")) {
    return "This result was for a different X account than the one this campaign asked you to follow.";
  }
  if (text.includes("fingerprint") || text.includes("matches this requirement") || text.includes("template")) {
    return "This result doesn’t match what this campaign asked for.";
  }
  if (text.includes("signature")) {
    return "We couldn’t confirm the result. Please try again.";
  }
  if (text.includes("recipient")) {
    return "This result was made for a different wallet. Connect the wallet you used to verify.";
  }
  return "Your account is real, but it doesn’t meet this requirement yet.";
}

export const TBNB_FAUCET = "https://www.bnbchain.org/en/testnet-faucet";

export type WalletTxErrorKind = "rejected" | "wrong_network" | "insufficient_funds" | "revert" | "unknown";

export interface WalletTxError {
  kind: WalletTxErrorKind;
  title: string;
  detail: string;
  revertName?: string;
}

const REVERT_HELP: Record<string, { title: string; detail: string }> = {
  WrongRecipient: {
    title: "This proof belongs to a different wallet",
    detail: "Connect the wallet you used to verify, then try again.",
  },
  SourceAlreadyClaimed: {
    title: "This login was already used",
    detail: "This account was already used with a different wallet on this campaign.",
  },
  WalletBoundToOtherSource: {
    title: "This wallet is already linked to a different account",
    detail: "Connect the wallet that originally saved this spot, or use the same login as before.",
  },
  StaleAttestation: {
    title: "This confirmation has expired",
    detail: "Please verify the requirement again, then save your spot.",
  },
  FutureAttestation: {
    title: "This confirmation is ahead of the network clock",
    detail: "Wait a moment, then try again. If it keeps happening, verify the requirement again.",
  },
  TemplateNotAllowed: {
    title: "This result doesn’t match the campaign",
    detail: "The proof isn’t for the requirement this campaign asked for. Verify again from this page.",
  },
  ConditionsMismatch: {
    title: "This result doesn’t match the campaign",
    detail: "The proof doesn’t match what this campaign asked for. Verify again from this page.",
  },
  PassCheckFailed: {
    title: "This result doesn’t meet the requirement",
    detail: "Your account is real, but it doesn’t meet this requirement yet.",
  },
  CampaignNotActive: {
    title: "This campaign isn’t accepting saves right now",
    detail: "It may not have opened yet, or it may have closed. Check the dates and try again later.",
  },
  NoSuchCampaign: {
    title: "This campaign isn’t on the network",
    detail: "The organizer may still need to publish it. Refresh the page, or come back later.",
  },
  BadRuleIndex: {
    title: "This requirement isn’t on the published campaign",
    detail: "Refresh the page and try again. If it keeps happening, let the organizer know.",
  },
  MissingSourceId: {
    title: "This proof is missing an account identifier",
    detail: "Please verify the requirement again, then save your spot.",
  },
};

function collectErrorText(err: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown, depth: number) => {
    if (value == null || depth > 8 || seen.has(value)) return;
    if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
      parts.push(String(value));
      return;
    }
    if (typeof value !== "object") return;
    seen.add(value);
    const o = value as Record<string, unknown>;
    for (const key of ["name", "shortMessage", "message", "details", "reason", "errorName", "code"]) {
      const v = o[key];
      if (typeof v === "string" || typeof v === "number") parts.push(String(v));
    }
    if (Array.isArray(o.metaMessages)) {
      for (const m of o.metaMessages) if (typeof m === "string") parts.push(m);
    }
    if (o.data && typeof o.data === "object") walk(o.data, depth + 1);
    if (typeof o.walk === "function") {
      try {
        (o.walk as (fn: (x: unknown) => void) => void)((x) => walk(x, depth + 1));
      } catch { /* ignore */ }
    }
    walk(o.cause, depth + 1);
  };
  walk(err, 0);
  return parts.join(" ");
}

function isUserRejected(text: string): boolean {
  const lower = text.toLowerCase();
  if (/execution reverted|contract function|custom error/.test(lower)) return false;
  return (
    /\b4001\b/.test(text) ||
    /userrejectedrequesterror/i.test(text) ||
    /action_rejected/i.test(text) ||
    /user (rejected|denied|cancelled|canceled)/i.test(text) ||
    /rejected the request/i.test(text) ||
    /denied transaction/i.test(text) ||
    /request rejected by user/i.test(text)
  );
}

function isWrongNetwork(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /chain mismatch|chainmismatcherror/i.test(text) ||
    /chain not configured|chainnotconfigured/i.test(text) ||
    /unrecognized chain|unknown chain|unsupported chain/i.test(text) ||
    /does not match the target chain/i.test(text) ||
    /wallet_switchethereumchain|addethereumchain|\b4902\b/i.test(text) ||
    /not added.{0,40}network|network.{0,40}not added/i.test(lower) ||
    /wrong (network|chain)|connected to the wrong/i.test(text) ||
    /switch (to|network|chain)/i.test(lower) && /chain|network/.test(lower)
  );
}

function isInsufficientFunds(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /insufficient (funds|balance|native)/i.test(lower) ||
    /exceeds (the )?((account|wallet) )?balance/i.test(lower) ||
    /not enough (funds|tbnb|bnb|gas|balance)/i.test(lower) ||
    /doesn't have enough funds|does not have enough funds/i.test(lower) ||
    /insufficient_funds/i.test(lower)
  );
}

function extractRevertName(text: string): string | undefined {
  const names = Object.keys(REVERT_HELP);
  for (const name of names) {
    const re = new RegExp(`\\b${name}\\b`);
    if (re.test(text)) return name;
  }
  const m = text.match(/\berror\s+([A-Z][A-Za-z0-9]+)\s*\(/);
  return m?.[1];
}

export function explainWalletError(err: unknown): WalletTxError {
  const text = collectErrorText(err);
  if (isUserRejected(text)) {
    return {
      kind: "rejected",
      title: "You declined the request in your wallet",
      detail: "Nothing was sent. Click Save my spot again when you’re ready to approve it.",
    };
  }
  if (isWrongNetwork(text)) {
    return {
      kind: "wrong_network",
      title: "Your wallet is on the wrong network",
      detail: "This campaign uses BNB Smart Chain Testnet. Switch to BSC testnet, then try again.",
    };
  }
  if (isInsufficientFunds(text)) {
    return {
      kind: "insufficient_funds",
      title: "Not enough tBNB for gas",
      detail: "This wallet needs a little tBNB on BNB testnet to pay the network fee. It’s test funds, not real money. Get some from the official faucet, then try again.",
    };
  }
  const revertName = extractRevertName(text);
  if (revertName) {
    const help = REVERT_HELP[revertName];
    return {
      kind: "revert",
      title: help?.title ?? "The network rejected this request",
      detail: help?.detail ?? `The contract stopped the transaction (${revertName}).`,
      revertName,
    };
  }
  return {
    kind: "unknown",
    title: "Your wallet didn’t finish",
    detail: "You can try again, or skip this if the organizer said it’s optional.",
  };
}
