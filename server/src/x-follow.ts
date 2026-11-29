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

export function isTemplateUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim());
}

export function resolveXFollowTemplateId(configured?: string | null): string {
  const id = (configured ?? "").trim();
  return isTemplateUuid(id) ? id : X_FOLLOW_TEMPLATE_ID;
}

/** Single-request template: STREQ following=true and target core.screen_name. No participant account field. */
export function followAttConditions(handle: string): AttCondition[][] {
  const h = normalizeHandle(handle);
  return [
    [
      { field: FOLLOWING_PATH, op: "STREQ", value: "true" },
      { field: TARGET_SCREEN_PATH, op: "STREQ", value: h },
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

  checks.push({ name: "request is X follow status", ok: isFollowRequestUrl(url) });

  const urlHandle = screenNameFromRequestUrl(url);
  if (urlHandle) {
    checks.push({
      name: "request URL target handle",
      ok: canonicalHandle(urlHandle) === want,
      detail: canonicalHandle(urlHandle) === want ? "matches campaign handle" : "does not match campaign handle",
    });
  } else {
    checks.push({
      name: "request URL target handle",
      ok: true,
      detail: "handle not in URL; binding checked via conditions",
    });
  }

  const conds = flattenConditions(att.attConditions);
  const followingOk = conds.some((c) => isFollowingField(c.field) && isEqOp(c.op) && String(c.value ?? "").toLowerCase() === "true");
  checks.push({ name: "following is true", ok: followingOk });

  const handleCond = conds.find((c) => isTargetScreenField(c.field) && isEqOp(c.op) && typeof c.value === "string");
  checks.push({
    name: "attested target handle",
    ok: !!handleCond && canonicalHandle(handleCond.value!) === want,
    detail: handleCond ? (canonicalHandle(handleCond.value!) === want ? "matches campaign handle" : "does not match campaign handle") : "missing",
  });

  const paths = (att.reponseResolve ?? []).map((r) => r.parsePath || "");
  checks.push({ name: "response includes following field", ok: paths.some((p) => isFollowingField(p)) });

  let data: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(att.data ?? "");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    data = null;
  }
  if (data && "following" in data) {
    const v = String(data.following).toLowerCase();
    checks.push({ name: "data.following", ok: v === "true" || v === "1" });
  }
  if (data) {
    for (const [k, val] of Object.entries(data)) {
      const isTarget = isTargetScreenField(k) || k === "target_screen_name" || k === "screen_name";
      if (!isTarget || typeof val !== "string") continue;
      checks.push({
        name: "data target handle",
        ok: canonicalHandle(val) === want,
        detail: canonicalHandle(val) === want ? "matches campaign handle" : "does not match campaign handle",
      });
    }
  }

  return checks;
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
