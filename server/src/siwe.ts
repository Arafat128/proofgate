import { getAddress, isAddress, verifyMessage } from "viem";

export const SIWE_VERSION = "1";
export const SIWE_STATEMENT = "Sign in to ProofGate to manage your campaigns. This request will not send a transaction or cost any gas.";
export const NONCE_TTL_MS = 10 * 60 * 1000;

export interface SiweFields {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  version: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

/** Hostnames we accept in a SIWE domain, plus full origins for URI. */
export function allowedOrigins(corsOrigin: string, extra: string[] = []): string[] {
  const raw = [...corsOrigin.split(","), ...extra, "http://localhost:3000", "http://127.0.0.1:3000"];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of raw) {
    const v = s.trim().replace(/\/$/, "");
    if (!v || v === "*" || seen.has(v)) continue;
    try {
      const u = new URL(v);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      seen.add(v);
      out.push(v);
    } catch { /* skip */ }
  }
  return out;
}

export function originHost(origin: string): string {
  return new URL(origin).host;
}

export function isAllowedOrigin(origin: string, allowed: string[]): boolean {
  const v = origin.trim().replace(/\/$/, "");
  return allowed.includes(v);
}

export function isAllowedDomain(domain: string, allowed: string[]): boolean {
  const d = domain.trim().toLowerCase();
  return allowed.some((o) => originHost(o).toLowerCase() === d);
}

export function buildSiweMessage(f: SiweFields): string {
  return [
    `${f.domain} wants you to sign in with your Ethereum account:`,
    f.address,
    "",
    f.statement,
    "",
    `URI: ${f.uri}`,
    `Version: ${f.version}`,
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
    `Expiration Time: ${f.expirationTime}`,
  ].join("\n");
}

export function parseSiweMessage(message: string): SiweFields | null {
  const lines = message.replace(/\r\n/g, "\n").split("\n");
  if (lines.length < 11) return null;
  const intro = /^(.*) wants you to sign in with your Ethereum account:$/.exec(lines[0] ?? "");
  if (!intro) return null;
  const domain = intro[1]!.trim();
  const address = (lines[1] ?? "").trim();
  if (!isAddress(address)) return null;
  if (lines[2] !== "") return null;
  const rest = lines.slice(3);
  const blank = rest.findIndex((l) => l === "");
  if (blank < 0) return null;
  const statement = rest.slice(0, blank).join("\n");
  const fields: Record<string, string> = {};
  for (const line of rest.slice(blank + 1)) {
    const m = /^([A-Za-z][A-Za-z0-9 ]*): (.*)$/.exec(line);
    if (!m) return null;
    fields[m[1]!] = m[2]!;
  }
  const chainId = Number(fields["Chain ID"]);
  if (!Number.isInteger(chainId) || chainId <= 0) return null;
  if (!fields.Nonce || !fields.URI || !fields["Issued At"] || !fields["Expiration Time"]) return null;
  if ((fields.Version ?? "") !== SIWE_VERSION) return null;
  return {
    domain,
    address: getAddress(address),
    statement,
    uri: fields.URI,
    version: fields.Version!,
    chainId,
    nonce: fields.Nonce,
    issuedAt: fields["Issued At"],
    expirationTime: fields["Expiration Time"],
  };
}

export async function signatureMatches(address: string, message: string, signature: string): Promise<boolean> {
  try {
    return await verifyMessage({ address: getAddress(address), message, signature: signature as `0x${string}` });
  } catch {
    return false;
  }
}

export function uriMatchesOrigin(uri: string, origin: string): boolean {
  try {
    const u = new URL(uri);
    const o = new URL(origin);
    return u.origin === o.origin;
  } catch {
    return false;
  }
}
