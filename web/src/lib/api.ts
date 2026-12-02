import { readSessionToken } from "./session";
export const API = process.env.NEXT_PUBLIC_API_URL ?? "";

export interface Rule {
  idx: number; kind: string; label: string; templateId: string;
  fingerprint: string | null; conditionsHash: string | null;
  passKey: string | null; passValue: string | null; sourceKey: string | null;
  attConditions: unknown[][] | null;
  additionParams?: string | null;
}
export interface Campaign {
  id: string; name: string; description: string; logoUrl?: string; websiteUrl?: string;
  maxAgeSeconds: number;
  startTime: number; endTime: number; chainCampaignId: number | null; rules: Rule[];
  showPublicHandle?: boolean;
  ownerWallet?: string | null;
}
export type WalletCampaignStatus = "qualified" | "not_eligible" | "in_progress";
export interface WalletCampaign extends Campaign {
  status: WalletCampaignStatus;
  rulesProven: number;
  totalRules: number;
  savedOnChain: boolean;
}
export interface Check { name: string; ok: boolean; detail?: string }
export interface PublicConfig { mode: "live" | "mock"; appId: string; chainId: number; rpcUrl?: string; proofGateAddress: string | null; primusVerifier: string; adminAuth?: "local" | "token"; ownerKeyRequired?: boolean; auth?: "wallet" | "key"; xFollowTemplateId?: string | null }
export interface TemplateInfo { kind: string; title: string; status: string; templateId?: string; notes: string; source?: string; sourceKey?: string; suggestedConditions?: unknown[][] }

export const API_TIMEOUT_MS = 12_000;

function isAbortError(e: unknown): boolean {
  return e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");
}

export async function api<T>(path: string, init?: RequestInit & { admin?: string; timeoutMs?: number }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const token = init?.admin || readSessionToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const { admin: _admin, timeoutMs, signal, ...rest } = init ?? {};
  const timeout = timeoutMs ?? API_TIMEOUT_MS;
  const ac = new AbortController();
  if (signal) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener("abort", () => ac.abort(), { once: true });
  }
  const timeoutError = Object.assign(new Error("This is taking longer than expected. Please try again."), { status: 0, timeout: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ac.abort();
      reject(timeoutError);
    }, timeout);
  });
  let res: Response;
  try {
    res = await Promise.race([
      fetch(`${API}${path}`, { ...rest, signal: ac.signal, headers: { ...headers, ...(init?.headers as Record<string, string>) } }),
      timeoutPromise,
    ]);
  } catch (e) {
    if (e === timeoutError || isAbortError(e)) throw timeoutError;
    throw Object.assign(new Error("Couldn’t reach the server. Please try again."), { status: 0 });
  } finally {
    if (timer) clearTimeout(timer);
  }
  const text = await res.text();
  const body = text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
  if (!res.ok && res.status !== 422) {
    const msg = (body as { message?: string; error?: string })?.message
      ?? (body as { error?: string })?.error
      ?? res.statusText;
    throw Object.assign(new Error(msg), { status: res.status, body });
  }
  return body as T;
}

const VISITOR_KEY = "pg-voter";
const VISITOR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stable per-browser id used to count one upvote per visitor when no wallet is sent. */
export function readVisitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing && VISITOR_RE.test(existing)) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return "";
  }
}

export type ParticipantStatus = "qualified" | "not_eligible" | "in_progress";
export interface Participant {
  wallet: string;
  date: number;
  status: ParticipantStatus;
  rulesProven: number;
  totalRules: number;
}

export type TemplateRequestStatus = "new" | "in_progress" | "pending_review" | "changes_requested" | "done" | "declined";
export type TemplateRequestKind = "request" | "submission";
export interface TemplateField {
  path: string;
  meaning: string;
  condition: string;
  valueType: string;
}
export interface PublicAutoChecks {
  uuidOk: boolean;
  hostWarning: string | null;
  declaredFingerprint?: string | null;
  sample: {
    parsed?: boolean;
    error?: string;
    urlMatch?: boolean;
    methodMatch?: boolean;
    fieldsMatch?: boolean;
    missingFields?: string[];
    fingerprint?: string | null;
    fingerprintMatchesDeclared?: boolean;
    hasPersonalData?: boolean;
  } | null;
  publicFields: {
    parsed?: boolean;
    error?: string;
    fieldsMatch?: boolean;
    missingFields?: string[];
    hasPersonalData?: boolean;
  } | null;
}
export interface PublicTemplateRequest {
  id: string;
  kind?: TemplateRequestKind;
  title: string;
  status: TemplateRequestStatus;
  upvotes: number;
  createdAt: number;
  updatedAt: number;
  description?: string;
  sourceUrl?: string;
  exampleCondition?: string;
  projectName?: string;
  ownerNote?: string;
  templateId?: string | null;
  httpMethod?: string | null;
  fields?: TemplateField[];
  testSteps?: string | null;
  fingerprint?: string | null;
  autoChecks?: PublicAutoChecks | null;
}
export interface AdminTemplateRequest extends PublicTemplateRequest {
  contactX: string;
  contactTelegram: string;
  contactEmail: string;
  wallet: string;
  appId?: string;
  attestedNoSecrets?: boolean;
  sampleAttestation?: string;
  publicFields?: string;
  testCampaignId?: string;
}
