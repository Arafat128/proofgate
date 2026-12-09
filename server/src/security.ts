import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/** API responses: no framing, no MIME sniffing, no referrer, no caches of authenticated JSON. */
export const API_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export const MAX_ATTESTATION_BYTES = 128 * 1024;

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  for (const [k, v] of Object.entries(API_SECURITY_HEADERS)) res.setHeader(k, v);
  next();
}

export function hasForwardedHeaders(req: Pick<Request, "headers">): boolean {
  const h = req.headers ?? {};
  return Boolean(h["x-forwarded-for"] || h["x-real-ip"] || h["forwarded"] || h["x-forwarded-host"]);
}

/** Timing-safe Bearer comparison. Hashes both sides so length is not leaked by early return. */
export function bearerMatches(expected: string, authorization?: string | null): boolean {
  if (!expected) return false;
  const hdr = authorization ?? "";
  const prefix = "Bearer ";
  const got = hdr.startsWith(prefix) ? hdr.slice(prefix.length) : "";
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b) && hdr.startsWith(prefix);
}

/** Strip credentials and key-like query params before sending an RPC URL to the browser. */
export function publicRpcUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/key|token|secret|auth|password|api[_-]?id/i.test(key)) u.searchParams.delete(key);
    }
    // path segments like /v1/<apikey> are not guessed; callers should use a public RPC in CORS browser mode.
    return u.toString();
  } catch {
    return "";
  }
}

/** Client IP for rate limits. Behind a trusted proxy (TRUST_PROXY) Express resolves it from X-Forwarded-For. */
export function requestIp(req: Pick<Request, "ip" | "socket" | "app">): string {
  const trusted = Boolean(req.app?.get("trust proxy"));
  return (trusted ? req.ip : req.socket?.remoteAddress) ?? req.socket?.remoteAddress ?? req.ip ?? "unknown";
}

export function parseCorsOrigins(raw: string): string[] {
  const list = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && s !== "*");
  return list.length > 0 ? list : ["http://localhost:3000"];
}

export function attestationSize(att: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(att), "utf8");
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}
