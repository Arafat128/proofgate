import type { AttCondition } from "./types.js";
import { fingerprintOf } from "./fingerprint.js";

/** Primus template IDs are UUID-shaped. We accept any 8-4-4-4-12 hex form, not only RFC versions. */
export const TEMPLATE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const VALUE_TYPES = ["string", "number", "boolean", "json"] as const;
export type FieldValueType = (typeof VALUE_TYPES)[number];

export interface DeclaredField {
  path: string;
  meaning: string;
  condition: string;
  valueType: FieldValueType;
}

export interface AutoChecks {
  uuidOk: boolean;
  hostWarning: string | null;
  declaredFingerprint: string;
  sample: SampleCheck | null;
  publicFields: PublicFieldsCheck | null;
}

export interface SampleCheck {
  parsed: boolean;
  error?: string;
  urlMatch: boolean;
  methodMatch: boolean;
  fieldsMatch: boolean;
  missingFields: string[];
  fingerprint: string | null;
  fingerprintMatchesDeclared: boolean;
  personalDataWarnings: string[];
  hasPersonalData: boolean;
}

export interface PublicFieldsCheck {
  parsed: boolean;
  error?: string;
  fieldsMatch: boolean;
  missingFields: string[];
  personalDataWarnings: string[];
  hasPersonalData: boolean;
}

const KNOWN_HOST_SUFFIXES = [
  "github.com",
  "x.com",
  "twitter.com",
  "binance.com",
  "okx.com",
  "google.com",
  "linkedin.com",
  "discord.com",
  "instagram.com",
  "facebook.com",
  "reddit.com",
  "youtube.com",
  "tiktok.com",
  "coinbase.com",
  "bybit.com",
  "kraken.com",
  "kucoin.com",
  "primuslabs.xyz",
  "steamcommunity.com",
  "steampowered.com",
  "twitch.tv",
  "medium.com",
  "notion.so",
];

const SHORTENER_SUFFIXES = ["bit.ly", "t.co", "tinyurl.com", "goo.gl", "ow.ly", "is.gd", "buff.ly", "cutt.ly"];

const PERSONAL_KEY = /^(e-?mail|phone|mobile|tel|name|first_?name|last_?name|full_?name|display_?name|legal_?name|address|street|user_?id|userid|uid|account_?id|screen_?name|user_?name|username|ip(_?address)?|wallet|ssn|passport|dob|birth(day|date)?|password|secret|token|authorization|cookie|session)$/i;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const EVM_RE = /^0x[a-fA-F0-9]{40}$/;
const PHONE_RE = /^\+?\d[\d\s().-]{8,}$/;

export function isTemplateUuid(id: string): boolean {
  return TEMPLATE_UUID_RE.test(id.trim());
}

export function keyFromPath(path: string): string {
  const clean = path.trim().replace(/^\$\.?/, "").replace(/\[[^\]]*\]/g, "");
  const parts = clean.split(".").filter(Boolean);
  return parts[parts.length - 1] ?? path.trim();
}

export function normalizeRequestUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  let s = u.toString();
  if (u.pathname !== "/" && s.endsWith("/")) s = s.slice(0, -1);
  return s;
}

function hostMatches(host: string, suffixes: string[]): boolean {
  const h = host.toLowerCase();
  return suffixes.some((s) => h === s || h.endsWith(`.${s}`));
}

export function hostWarningFor(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "This doesn’t look like a valid URL.";
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:") {
    return "This URL is not HTTPS. Templates should usually call an https endpoint.";
  }
  if (host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return "This URL points at a local or IP address, which is unusual for a public data source.";
  }
  if (hostMatches(host, SHORTENER_SUFFIXES)) {
    return "This looks like a URL shortener. Please use the real data-source URL the template requests.";
  }
  if (!hostMatches(host, KNOWN_HOST_SUFFIXES)) {
    return "We don’t recognize this host yet. That’s fine — we’ll review it — but double-check that this is the URL the template actually calls.";
  }
  return null;
}

export function parseDeclaredCondition(condition: string, fallbackField: string): AttCondition | null {
  const s = condition.trim();
  const m = s.match(/^(?:(\$\.[\w.[\]*]+)|([\w.]+))\s*(>=|<=|!=|==|=|>|<)\s*(.+)$/);
  if (!m) return null;
  const fieldPath = (m[1] || m[2] || fallbackField).trim();
  const field = keyFromPath(fieldPath) || fallbackField;
  const rawOp = m[3] ?? "=";
  const op = rawOp === "==" ? "=" : rawOp;
  const value = (m[4] ?? "").trim().replace(/^['"]|['"]$/g, "");
  return { field, op, value };
}

export function suggestedConditionsOf(fields: DeclaredField[]): AttCondition[][] | null {
  const conds = fields
    .map((f) => parseDeclaredCondition(f.condition, keyFromPath(f.path)))
    .filter((c): c is AttCondition => c !== null);
  return conds.length ? [conds] : null;
}

export function declaredFingerprintOf(sourceUrl: string, method: string, fields: DeclaredField[]): `0x${string}` {
  return fingerprintOf({
    request: { url: sourceUrl.trim(), method: method.trim().toUpperCase(), header: "{}", body: "" },
    reponseResolve: fields.map((f) => ({
      keyName: keyFromPath(f.path),
      parseType: "",
      parsePath: f.path.trim(),
    })),
  });
}

function looksPersonalValue(v: string): boolean {
  const s = v.trim();
  return EMAIL_RE.test(s) || EVM_RE.test(s) || PHONE_RE.test(s);
}

function walkRedact(value: unknown, path: string, warnings: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, i) => walkRedact(item, path ? `${path}[${i}]` : `[${i}]`, warnings));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = path ? `${path}.${k}` : k;
      if (PERSONAL_KEY.test(k)) {
        warnings.push(`${next} looks like a personal identifier and was redacted`);
        out[k] = "[redacted]";
      } else {
        out[k] = walkRedact(v, next, warnings);
      }
    }
    return out;
  }
  if (typeof value === "string" && looksPersonalValue(value)) {
    warnings.push(`${path || "a value"} looks like personal data and was redacted`);
    return "[redacted]";
  }
  return value;
}

export function redactPersonal(data: unknown): { value: unknown; warnings: string[] } {
  const warnings: string[] = [];
  return { value: walkRedact(data, "", warnings), warnings };
}

export function parseJsonInput(raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: false, error: "empty" };
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return { ok: false, error: "empty" };
    try {
      return { ok: true, value: JSON.parse(s) };
    } catch {
      return { ok: false, error: "That doesn’t look like valid JSON." };
    }
  }
  if (typeof raw === "object") return { ok: true, value: raw };
  return { ok: false, error: "That doesn’t look like valid JSON." };
}

interface ResolveRow {
  keyName: string;
  parseType: string;
  parsePath: string;
}

function asResolveList(raw: unknown): ResolveRow[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ResolveRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string, unknown>;
    const parsePath = typeof r.parsePath === "string" ? r.parsePath : "";
    const keyName = typeof r.keyName === "string" ? r.keyName : "";
    if (!parsePath && !keyName) return null;
    out.push({
      keyName,
      parseType: typeof r.parseType === "string" ? r.parseType : "",
      parsePath,
    });
  }
  return out;
}

function fieldDeclaredInResolves(field: DeclaredField, resolves: ResolveRow[]): boolean {
  const path = field.path.trim();
  const key = keyFromPath(field.path);
  return resolves.some((r) => r.parsePath === path || r.parsePath.endsWith(path) || path.endsWith(r.parsePath) || r.keyName === key);
}

export function sanitizeSample(att: {
  request: { url: string; method: string };
  reponseResolve: ResolveRow[];
  attConditions?: unknown;
  data?: unknown;
  timestamp?: unknown;
}): { sample: Record<string, unknown>; warnings: string[] } {
  let data: unknown = att.data;
  const warnings: string[] = [];
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      // keep as opaque string only if it doesn't look personal
      if (typeof data === "string" && looksPersonalValue(data)) {
        warnings.push("The sample data string looked like personal data and was redacted");
        data = "[redacted]";
      }
    }
  }
  const redacted = redactPersonal(data ?? null);
  warnings.push(...redacted.warnings);
  return {
    sample: {
      request: { url: att.request.url, method: att.request.method, header: "{}", body: "" },
      reponseResolve: att.reponseResolve,
      ...(att.attConditions !== undefined ? { attConditions: att.attConditions } : {}),
      data: redacted.value,
      ...(att.timestamp !== undefined ? { timestamp: att.timestamp } : {}),
    },
    warnings,
  };
}

export function inspectSampleAttestation(
  raw: unknown,
  declared: { sourceUrl: string; method: string; fields: DeclaredField[]; declaredFingerprint: string },
): { check: SampleCheck; sanitized: string } {
  const parsed = parseJsonInput(raw);
  if (!parsed.ok) {
    return {
      check: {
        parsed: false,
        error: parsed.error,
        urlMatch: false,
        methodMatch: false,
        fieldsMatch: false,
        missingFields: declared.fields.map((f) => f.path),
        fingerprint: null,
        fingerprintMatchesDeclared: false,
        personalDataWarnings: [],
        hasPersonalData: false,
      },
      sanitized: "",
    };
  }
  const obj = parsed.value as Record<string, unknown>;
  const request = obj.request && typeof obj.request === "object" ? (obj.request as Record<string, unknown>) : null;
  const url = typeof request?.url === "string" ? request.url : "";
  const method = typeof request?.method === "string" ? request.method : "";
  const resolves = asResolveList(obj.reponseResolve);
  if (!url || !method || !resolves) {
    return {
      check: {
        parsed: false,
        error: "The sample must include request.url, request.method, and reponseResolve.",
        urlMatch: false,
        methodMatch: false,
        fieldsMatch: false,
        missingFields: declared.fields.map((f) => f.path),
        fingerprint: null,
        fingerprintMatchesDeclared: false,
        personalDataWarnings: [],
        hasPersonalData: false,
      },
      sanitized: "",
    };
  }
  let urlMatch = false;
  try {
    urlMatch = normalizeRequestUrl(url) === normalizeRequestUrl(declared.sourceUrl);
  } catch {
    urlMatch = url.trim() === declared.sourceUrl.trim();
  }
  const methodMatch = method.trim().toUpperCase() === declared.method.trim().toUpperCase();
  const missingFields = declared.fields.filter((f) => !fieldDeclaredInResolves(f, resolves)).map((f) => f.path);
  const fp = fingerprintOf({
    request: { url, method, header: "{}", body: "" },
    reponseResolve: resolves,
  });
  const { sample, warnings } = sanitizeSample({
    request: { url, method },
    reponseResolve: resolves,
    attConditions: obj.attConditions,
    data: obj.data,
    timestamp: obj.timestamp,
  });
  return {
    check: {
      parsed: true,
      urlMatch,
      methodMatch,
      fieldsMatch: missingFields.length === 0,
      missingFields,
      fingerprint: fp,
      fingerprintMatchesDeclared: fp.toLowerCase() === declared.declaredFingerprint.toLowerCase(),
      personalDataWarnings: warnings,
      hasPersonalData: warnings.length > 0,
    },
    sanitized: JSON.stringify(sample),
  };
}

export function inspectPublicFields(
  raw: unknown,
  fields: DeclaredField[],
): { check: PublicFieldsCheck; sanitized: string } {
  const parsed = parseJsonInput(raw);
  if (!parsed.ok) {
    return {
      check: {
        parsed: false,
        error: parsed.error === "empty" ? "empty" : parsed.error,
        fieldsMatch: false,
        missingFields: fields.map((f) => f.path),
        personalDataWarnings: [],
        hasPersonalData: false,
      },
      sanitized: "",
    };
  }
  const value = parsed.value;
  const keys = new Set<string>();
  const collect = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") {
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        keys.add(k);
        collect(child);
      }
    }
  };
  collect(value);
  const missingFields = fields.filter((f) => !keys.has(keyFromPath(f.path)) && !keys.has(f.path)).map((f) => f.path);
  const { value: redacted, warnings } = redactPersonal(value);
  return {
    check: {
      parsed: true,
      fieldsMatch: missingFields.length === 0,
      missingFields,
      personalDataWarnings: warnings,
      hasPersonalData: warnings.length > 0,
    },
    sanitized: JSON.stringify(redacted),
  };
}

export function runSubmitChecks(input: {
  templateId: string;
  sourceUrl: string;
  method: string;
  fields: DeclaredField[];
  sampleAttestation?: unknown;
  publicFields?: unknown;
}): { checks: AutoChecks; sanitizedSample: string; sanitizedPublicFields: string; fingerprint: string } {
  const declaredFingerprint = declaredFingerprintOf(input.sourceUrl, input.method, input.fields);
  const hasSample = input.sampleAttestation !== undefined && input.sampleAttestation !== null && String(input.sampleAttestation).trim() !== "";
  const hasPublic = input.publicFields !== undefined && input.publicFields !== null && String(input.publicFields).trim() !== "";
  const sample = hasSample
    ? inspectSampleAttestation(input.sampleAttestation, {
        sourceUrl: input.sourceUrl,
        method: input.method,
        fields: input.fields,
        declaredFingerprint,
      })
    : null;
  const publicFields = !hasSample && hasPublic ? inspectPublicFields(input.publicFields, input.fields) : hasPublic ? inspectPublicFields(input.publicFields, input.fields) : null;
  const fingerprint = sample?.check.fingerprint || declaredFingerprint;
  return {
    checks: {
      uuidOk: isTemplateUuid(input.templateId),
      hostWarning: hostWarningFor(input.sourceUrl),
      declaredFingerprint,
      sample: sample?.check ?? null,
      publicFields: publicFields?.check ?? null,
    },
    sanitizedSample: sample?.sanitized ?? "",
    sanitizedPublicFields: publicFields?.sanitized ?? "",
    fingerprint,
  };
}

/** Public credit for a community template. Never uses email or a wallet. */
export function submitterCredit(input: { contactX?: string; projectName?: string }): string {
  const handle = (input.contactX ?? "").replace(/^@/, "").trim();
  if (handle) return `@${handle}`;
  const project = (input.projectName ?? "").trim();
  if (project) return project;
  return "a community member";
}
