export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

export interface Rule {
  idx: number; kind: string; label: string; templateId: string;
  fingerprint: string | null; conditionsHash: string | null;
  passKey: string | null; passValue: string | null; sourceKey: string | null;
  attConditions: unknown[][] | null;
}
export interface Campaign {
  id: string; name: string; description: string; logoUrl?: string; websiteUrl?: string;
  maxAgeSeconds: number;
  startTime: number; endTime: number; chainCampaignId: number | null; rules: Rule[];
}
export type WalletCampaignStatus = "qualified" | "not_eligible" | "in_progress";
export interface WalletCampaign extends Campaign {
  status: WalletCampaignStatus;
  rulesProven: number;
  totalRules: number;
  savedOnChain: boolean;
}
export interface Check { name: string; ok: boolean; detail?: string }
export interface PublicConfig { mode: "live" | "mock"; appId: string; chainId: number; proofGateAddress: string | null; primusVerifier: string; adminAuth?: "local" | "token"; ownerKeyRequired?: boolean }
export interface TemplateInfo { kind: string; title: string; status: string; templateId?: string; notes: string; sourceKey?: string; suggestedConditions?: unknown[][] }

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

export type TemplateRequestStatus = "new" | "in_progress" | "done" | "declined";
export interface PublicTemplateRequest {
  id: string;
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
}
export interface AdminTemplateRequest extends PublicTemplateRequest {
  contactX: string;
  contactTelegram: string;
  contactEmail: string;
  wallet: string;
}
