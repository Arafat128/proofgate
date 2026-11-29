export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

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
}
export type WalletCampaignStatus = "qualified" | "not_eligible" | "in_progress";
export interface WalletCampaign extends Campaign {
  status: WalletCampaignStatus;
  rulesProven: number;
  totalRules: number;
  savedOnChain: boolean;
}
export interface Check { name: string; ok: boolean; detail?: string }
export interface PublicConfig { mode: "live" | "mock"; appId: string; chainId: number; rpcUrl?: string; proofGateAddress: string | null; primusVerifier: string; adminAuth?: "local" | "token"; ownerKeyRequired?: boolean; xFollowTemplateId?: string | null }
export interface TemplateInfo { kind: string; title: string; status: string; templateId?: string; notes: string; source?: string; sourceKey?: string; suggestedConditions?: unknown[][] }

export async function api<T>(path: string, init?: RequestInit & { admin?: string }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init?.admin) headers.authorization = `Bearer ${init.admin}`;
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) } });
  const text = await res.text();
  const body = text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
  if (!res.ok && res.status !== 422) throw Object.assign(new Error((body as { error?: string })?.error ?? res.statusText), { status: res.status, body });
  return body as T;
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
