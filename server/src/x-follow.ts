import type { AttCondition, PrimusAttestation } from "./types.js";

/** Built-in DevHub template (Lab Master, private to this appId, status Available). Public ID, not a secret. */
export const X_FOLLOW_TEMPLATE_ID = "a3e54876-7876-4ec5-a733-8f3594d6f582";

/** @deprecated The template is registered; kept so older tests/docs still compile. */
export const PENDING_X_FOLLOW_TEMPLATE_ID = X_FOLLOW_TEMPLATE_ID;

/** Current GraphQL query id in the DevHub URL path. X can rotate this; binding matches any id. */
export const X_FOLLOW_QUERY_ID = "AMIBMjtxEEATh4z8V9GtRg";

export const FOLLOWING_PATH = "$.data.user.result.relationship_perspectives.following";
export const TARGET_SCREEN_PATH = "$.data.user.result.core.screen_name";

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

export function normalizeHandle(input: string): string {
  let s = input.trim();
  s = s.replace(/^@+/, "");
  s = s.replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "");
  s = s.split(/[/?#]/)[0] ?? s;
  return s.trim();
}

export function isValidHandle(handle: string): boolean {
  return HANDLE_RE.test(normalizeHandle(handle));
}

export function canonicalHandle(handle: string): string {
  return normalizeHandle(handle).toLowerCase();
}

/** Most "follow an X account" requirements one campaign may include. */
export const MAX_X_FOLLOW_RULES = 5;

export interface FollowRuleSetProblem {
  error: string;
  message: string;
}

/** Limits and uniqueness for the follow requirements of one campaign (handles compare case-insensitively, without @). */
export function checkFollowRuleSet(rules: { kind: string; targetHandle?: string | null }[]): FollowRuleSetProblem | null {
  const follows = rules.filter((r) => r.kind === "x_follow");
  if (follows.length > MAX_X_FOLLOW_RULES) {
    return {
      error: "too many follow requirements",
      message: `A campaign can include up to ${MAX_X_FOLLOW_RULES} “Follow an X account” requirements.`,
    };
  }
  const seen = new Set<string>();
  for (const r of follows) {
    const key = canonicalHandle(r.targetHandle ?? "");
    if (!key) continue;
    if (seen.has(key)) {
      return {
        error: "duplicate follow account",
        message: `@${normalizeHandle(r.targetHandle ?? "")} is listed more than once. Each “Follow an X account” requirement needs a different account.`,
      };
    }
    seen.add(key);
  }
  return null;
}

export function isTemplateUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim());
}

export function resolveXFollowTemplateId(configured?: string | null): string {
  const id = (configured ?? "").trim();
  return isTemplateUuid(id) ? id : X_FOLLOW_TEMPLATE_ID;
}

/**
 * Conditions the attestor actually returns for this template (observed 29 Nov 2026).
 * DevHub reveals all three data items; it does not apply campaign STREQ in the certificate.
 * Binding of following=true and the target handle is checked on signed `data` + URL.
 */
export const X_FOLLOW_ATT_CONDITIONS_JSON =
  '[{"op":"REVEAL_STRING","field":"$.data.user.result.relationship_perspectives.following","reveal_id":"following"},{"op":"REVEAL_STRING","field":"$.data.user.result.rest_id","reveal_id":"rest_id"},{"op":"REVEAL_STRING","field":"$.data.user.result.core.screen_name","reveal_id":"screen_name"}]';

export const X_FOLLOW_CONDITIONS_HASH =
  "0x58100c12ded88beb64f5d427fc30b16f39f964209e645e49b32b16d62c734ad9" as const;

export function followAttConditions(_handle?: string): AttCondition[][] {
  return [
    [
      { field: FOLLOWING_PATH, op: "REVEAL_STRING", reveal_id: "following" },
      { field: "$.data.user.result.rest_id", op: "REVEAL_STRING", reveal_id: "rest_id" },
      { field: TARGET_SCREEN_PATH, op: "REVEAL_STRING", reveal_id: "screen_name" },
    ],
  ];
}

export function followAdditionParams(handle: string, extra?: { restId?: string }): string {
  const h = normalizeHandle(handle);
  return JSON.stringify({
    algorithmType: "proxytls",
    launch_page: `https://x.com/${h}`,
    targetHandle: h,
    ...(extra?.restId ? { targetRestId: extra.restId } : {}),
  });
}

export function followRuleLabel(handle: string): string {
  return `Follow @${normalizeHandle(handle)} on X`;
}

export function targetHandleFromAdditionParams(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { targetHandle?: unknown };
    if (typeof o.targetHandle === "string" && isValidHandle(o.targetHandle)) return normalizeHandle(o.targetHandle);
  } catch {
    /* ignore */
  }
  return null;
}

export function targetHandleFromLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const m = label.match(/Follow @([A-Za-z0-9_]{1,15}) on X/i);
  return m?.[1] && isValidHandle(m[1]) ? normalizeHandle(m[1]) : null;
}

export function targetHandleOf(rule: { additionParams?: string | null; label?: string | null; attConditions?: unknown }): string | null {
  return targetHandleFromAdditionParams(rule.additionParams) ?? handleFromConditions(rule.attConditions) ?? targetHandleFromLabel(rule.label);
}

function handleFromConditions(raw: unknown): string | null {
  for (const c of flattenConditions(raw)) {
    if (isTargetScreenField(c.field) && typeof c.value === "string" && isValidHandle(c.value)) return normalizeHandle(c.value);
  }
  return null;
}

/** Test / docs helper: a UserByScreenName URL with the handle in `variables`. */
export function userByScreenNameUrl(handle: string, queryId = X_FOLLOW_QUERY_ID): string {
  const variables = encodeURIComponent(JSON.stringify({ screen_name: normalizeHandle(handle) }));
  return `https://x.com/i/api/graphql/${queryId}/UserByScreenName?variables=${variables}`;
}

export function screenNameFromRequestUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const variables = u.searchParams.get("variables");
    if (variables) {
      const v = JSON.parse(variables) as { screen_name?: unknown };
      if (typeof v.screen_name === "string" && v.screen_name) return v.screen_name;
    }
    for (const key of ["target_screen_name", "screen_name"]) {
      const v = u.searchParams.get(key);
      if (v) return v;
    }
  } catch {
    /* fall through to regex */
  }
  const encoded = url.match(/screen_name(?:%22|")\s*(?:%3A|:)\s*(?:%22|")([A-Za-z0-9_]+)/i);
  if (encoded?.[1]) return encoded[1];
  const q = url.match(/[?&](?:target_)?screen_name=([A-Za-z0-9_]+)/i);
  return q?.[1] ?? null;
}

export function isFollowRequestUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const path = u.pathname;
    if (/UserByScreenName/i.test(path)) return true;
    if (/friendships\/show/i.test(path)) return true;
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "t.co") return true;
    return false;
  } catch {
    return /UserByScreenName|friendships\/show/i.test(url);
  }
}

export function flattenConditions(raw: unknown): AttCondition[] {
  let v: unknown = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const out: AttCondition[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) {
      for (const i of x) walk(i);
      return;
    }
    if (x && typeof x === "object" && "op" in x && "field" in x) out.push(x as AttCondition);
  };
  walk(v);
  return out;
}

export function isFollowingField(field: string): boolean {
  const f = field.toLowerCase();
  return f === "following" || f.endsWith(".following") || f.includes("relationship_perspectives.following") || f.endsWith("legacy.following");
}

export function isTargetScreenField(field: string): boolean {
  const f = field.toLowerCase();
  return f.includes("core.screen_name") || f.includes("legacy.screen_name") || f.endsWith("result.screen_name");
}

export interface BindingCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

/**
 * Always-on binding so a proof of following @A cannot be reused for @B, even when the
 * campaign rule is not yet fingerprint-calibrated. Details never include personal ids.
 */
export function checkXFollowBinding(
  att: Pick<PrimusAttestation, "request" | "reponseResolve" | "attConditions" | "data">,
  targetHandle: string,
): BindingCheck[] {
  const want = canonicalHandle(targetHandle);
  const checks: BindingCheck[] = [];
  const url = att.request?.url ?? "";

  checks.push({ name: "This is a follow check", ok: isFollowRequestUrl(url) });

  const urlHandle = screenNameFromRequestUrl(url);
  if (urlHandle) {
    checks.push({
      name: "Follows the required account",
      ok: canonicalHandle(urlHandle) === want,
      detail: canonicalHandle(urlHandle) === want ? "matches" : "does not match",
    });
  } else {
    checks.push({
      name: "Follows the required account",
      ok: true,
      detail: "checked against campaign conditions",
    });
  }

  const conds = flattenConditions(att.attConditions);
  let data: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(att.data ?? "");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    data = null;
  }

  const followingStreq = conds.find((c) => isFollowingField(c.field) && isEqOp(c.op));
  const followingData = data && "following" in data ? String(data.following).toLowerCase() : null;
  let followingOk = false;
  if (followingStreq) followingOk = String(followingStreq.value ?? "").toLowerCase() === "true";
  else if (followingData !== null) followingOk = followingData === "true" || followingData === "1";
  checks.push({ name: "Account is following the required profile", ok: followingOk });

  const handleCond = conds.find((c) => isTargetScreenField(c.field) && isEqOp(c.op) && typeof c.value === "string");
  const dataHandle = dataHandleValue(data);
  let handleOk = false;
  let handleDetail = "missing";
  if (handleCond) {
    handleOk = canonicalHandle(handleCond.value!) === want;
    handleDetail = handleOk ? "matches" : "does not match";
  } else if (dataHandle) {
    handleOk = canonicalHandle(dataHandle) === want;
    handleDetail = handleOk ? "matches" : "does not match";
  }
  checks.push({ name: "Proof is for the required account", ok: handleOk, detail: handleDetail });

  const paths = (att.reponseResolve ?? []).map((r) => r.parsePath || "");
  checks.push({ name: "Follow status is present", ok: paths.some((p) => isFollowingField(p)) });

  return checks;
}

function dataHandleValue(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  for (const [k, val] of Object.entries(data)) {
    if (!(isTargetScreenField(k) || k === "target_screen_name" || k === "screen_name")) continue;
    if (typeof val === "string" && val) return val;
  }
  return null;
}

function isEqOp(op: string): boolean {
  return /^(STREQ|=+|==|===)$/i.test(op.trim());
}

export function pickXFollowTemplateId(opts: {
  envId?: string | null;
  custom?: { kind: string; templateId: string }[];
  requested?: string | null;
}): string {
  const requested = (opts.requested ?? "").trim();
  if (isTemplateUuid(requested)) return requested;
  const fromEnv = resolveXFollowTemplateId(opts.envId);
  if (fromEnv !== PENDING_X_FOLLOW_TEMPLATE_ID) return fromEnv;
  const hit = (opts.custom ?? []).find((t) => t.kind === "x_follow" && isTemplateUuid(t.templateId));
  return hit ? hit.templateId : X_FOLLOW_TEMPLATE_ID;
}

export function hasXAccountAnchor(rules: { kind?: string; templateId?: string }[]): boolean {
  return rules.some((r) => r.kind === "x_account" || r.templateId === "2e3160ae-8b1e-45e3-8c59-426366278b9d");
}
