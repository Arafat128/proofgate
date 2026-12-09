/**
 * Organizer auth is Sign-In with Ethereum (EIP-4361).
 *
 * Session transport: a short-lived, unguessable bearer token (`pg1_<hex>`)
 * stored by the browser in sessionStorage and sent as `Authorization: Bearer`.
 * We do not rely on HttpOnly cookies as the primary session. The web app on
 * Vercel and the API on a Cloudflare tunnel are different sites, so a
 * Set-Cookie from the API would be a third-party cookie and is often blocked.
 * A bearer token works cross-origin with ordinary CORS (no credentials).
 * Because the token is not a cookie, the browser will not attach it to a
 * cross-site form POST, which covers CSRF.
 *
 * ADMIN_TOKEN remains a server-side emergency fallback (treated as super-admin).
 * There is no public UI for it.
 */
import { randomBytes } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { getAddress, isAddress } from "viem";
import type { Config } from "./config.js";
import {
  consumeNonce,
  createSession,
  deleteSession,
  getOrganizer,
  getSession,
  insertNonce,
  listOrganizers,
  purgeExpiredAuth,
  upsertOrganizer,
  type Db,
  type OrganizerRow,
} from "./db.js";
import { adminAuthorized } from "./config.js";
import { hasForwardedHeaders } from "./security.js";
import { clientKey, hashKey } from "./template-requests.js";
import { createRateLimiter, type RateLimiter } from "./ratelimit.js";
import {
  NONCE_TTL_MS,
  SIWE_STATEMENT,
  SIWE_VERSION,
  allowedOrigins,
  buildSiweMessage,
  isAllowedDomain,
  isAllowedOrigin,
  parseSiweMessage,
  signatureMatches,
  uriMatchesOrigin,
} from "./siwe.js";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_PREFIX = "pg1_";

export type AuthRole = "organizer" | "superadmin";

export interface AuthContext {
  wallet: string | null;
  role: AuthRole;
  via: "session" | "admin-token";
  status: "active" | "suspended" | null;
}

export type AuthedRequest = Request & { auth?: AuthContext };

export function parseSuperAdmins(raw?: string): Set<string> {
  const out = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const v = part.trim();
    if (v && isAddress(v)) out.add(getAddress(v).toLowerCase());
  }
  return out;
}

function tokenOf(authorization?: string | null): string {
  const hdr = authorization ?? "";
  return hdr.startsWith("Bearer ") ? hdr.slice("Bearer ".length).trim() : "";
}

function newSessionId(): string {
  return SESSION_PREFIX + randomBytes(32).toString("hex");
}

function newNonce(): string {
  return randomBytes(16).toString("hex");
}

export async function resolveAuth(
  db: Db,
  config: Config,
  req: Request,
  now: number,
): Promise<AuthContext | null> {
  const authorization = req.header("authorization");
  const remote = req.socket?.remoteAddress ?? req.ip;
  if (adminAuthorized(config, { remoteAddress: remote, authorization, forwarded: hasForwardedHeaders(req) })) {
    return { wallet: null, role: "superadmin", via: "admin-token", status: null };
  }
  const token = tokenOf(authorization);
  if (!token.startsWith(SESSION_PREFIX)) return null;
  const row = await getSession(db, token);
  if (!row || row.expiresAt <= now) return null;
  const wallet = getAddress(row.wallet);
  const role: AuthRole = config.superAdmins.has(wallet.toLowerCase()) ? "superadmin" : "organizer";
  const org = await getOrganizer(db, wallet);
  const status = org?.status ?? "active";
  return { wallet, role, via: "session", status };
}

export function mountAuth(
  app: Express,
  deps: {
    db: Db;
    config: Config;
    now: () => number;
    nonceLimiter?: RateLimiter;
    verifyLimiter?: RateLimiter;
  },
) {
  const { db, config, now } = deps;
  const origins = allowedOrigins(config.CORS_ORIGIN);
  const nonceLimiter = deps.nonceLimiter ?? createRateLimiter({ max: 10, windowMs: 60_000, minIntervalMs: 0 });
  const verifyLimiter = deps.verifyLimiter ?? createRateLimiter({ max: 10, windowMs: 60_000, minIntervalMs: 0 });

  const limit = (limiter: RateLimiter) => (req: Request, res: Response, next: NextFunction) => {
    const r = limiter.check(hashKey(`auth:${clientKey(req)}`), now());
    if (!r.ok) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil(r.retryAfterMs / 1000))));
      return void res.status(429).json({ error: "too many requests", message: "Please wait a bit and try again." });
    }
    next();
  };

  app.post("/api/auth/nonce", limit(nonceLimiter), async (req, res) => {
    await purgeExpiredAuth(db, now());
    const raw = typeof req.body?.address === "string" ? req.body.address.trim() : "";
    if (!isAddress(raw)) return void res.status(400).json({ error: "invalid address", message: "Connect a valid wallet to sign in." });
    const address = getAddress(raw);
    const originHeader = typeof req.header("origin") === "string" ? req.header("origin")! : "";
    const bodyOrigin = typeof req.body?.origin === "string" ? req.body.origin.trim() : "";
    const origin = (originHeader || bodyOrigin).replace(/\/$/, "");
    if (!origin || !isAllowedOrigin(origin, origins)) {
      return void res.status(400).json({ error: "invalid origin", message: "This site isn’t allowed to request a sign-in." });
    }
    const domain = new URL(origin).host;
    const issuedAt = new Date(now()).toISOString();
    const expiresAt = now() + NONCE_TTL_MS;
    const nonce = newNonce();
    await insertNonce(db, {
      nonce,
      address: address.toLowerCase(),
      domain,
      uri: origin,
      chainId: config.CHAIN_ID,
      issuedAt,
      expiresAt,
    });
    const message = buildSiweMessage({
      domain,
      address,
      statement: SIWE_STATEMENT,
      uri: origin,
      version: SIWE_VERSION,
      chainId: config.CHAIN_ID,
      nonce,
      issuedAt,
      expirationTime: new Date(expiresAt).toISOString(),
    });
    res.json({ nonce, message, expiresAt, chainId: config.CHAIN_ID, statement: SIWE_STATEMENT });
  });

  app.post("/api/auth/verify", limit(verifyLimiter), async (req, res) => {
    await purgeExpiredAuth(db, now());
    const message = typeof req.body?.message === "string" ? req.body.message : "";
    const signature = typeof req.body?.signature === "string" ? req.body.signature : "";
    const fields = parseSiweMessage(message);
    if (!fields || !signature.startsWith("0x")) {
      return void res.status(400).json({ error: "invalid message", message: "That sign-in message isn’t valid." });
    }
    if (!isAllowedDomain(fields.domain, origins)) {
      return void res.status(400).json({ error: "invalid domain", message: "This site isn’t allowed to request a sign-in." });
    }
    const originMatch = origins.find((o) => uriMatchesOrigin(fields.uri, o) && new URL(o).host.toLowerCase() === fields.domain.toLowerCase());
    if (!originMatch) {
      return void res.status(400).json({ error: "invalid uri", message: "This site isn’t allowed to request a sign-in." });
    }
    if (fields.chainId !== config.CHAIN_ID) {
      return void res.status(400).json({ error: "wrong network", message: "Please switch to the required network and try again." });
    }
    if (fields.statement !== SIWE_STATEMENT || fields.version !== SIWE_VERSION) {
      return void res.status(400).json({ error: "invalid message", message: "That sign-in message isn’t valid." });
    }
    const exp = Date.parse(fields.expirationTime);
    if (!Number.isFinite(exp) || exp <= now()) {
      return void res.status(400).json({ error: "expired", message: "That sign-in request has expired. Please try again." });
    }
    const consumed = await consumeNonce(db, fields.nonce, fields.address, now());
    if (consumed === "used") return void res.status(400).json({ error: "nonce reused", message: "That sign-in request was already used. Please try again." });
    if (consumed === "expired") return void res.status(400).json({ error: "expired", message: "That sign-in request has expired. Please try again." });
    if (consumed !== "ok") return void res.status(400).json({ error: "invalid nonce", message: "That sign-in request is invalid. Please try again." });
    const ok = await signatureMatches(fields.address, message, signature);
    if (!ok) return void res.status(401).json({ error: "invalid signature", message: "The wallet signature couldn’t be verified." });

    const wallet = getAddress(fields.address);
    await upsertOrganizer(db, wallet, now());
    const org = await getOrganizer(db, wallet);
    if (org?.status === "suspended") {
      return void res.status(403).json({ error: "suspended", message: "This account has been suspended." });
    }
    const token = newSessionId();
    await createSession(db, token, wallet, now() + SESSION_TTL_MS, now());
    const role: AuthRole = config.superAdmins.has(wallet.toLowerCase()) ? "superadmin" : "organizer";
    res.json({
      token,
      wallet,
      role,
      expiresAt: now() + SESSION_TTL_MS,
    });
  });

  app.get("/api/auth/me", async (req, res) => {
    const auth = await resolveAuth(db, config, req, now());
    if (!auth) return void res.status(401).json({ error: "sign in required", message: "Sign in with your wallet to continue." });
    res.json({ wallet: auth.wallet, role: auth.role, via: auth.via, status: auth.status });
  });

  app.post("/api/auth/logout", async (req, res) => {
    const token = tokenOf(req.header("authorization"));
    if (token.startsWith(SESSION_PREFIX)) await deleteSession(db, token);
    res.json({ ok: true });
  });

  app.get("/api/admin/organizers", requireSuperAdmin(db, config, now), async (_req, res) => {
    res.json({ organizers: await listOrganizers(db) });
  });

  app.patch("/api/admin/organizers/:wallet", requireSuperAdmin(db, config, now), async (req, res) => {
    const raw = String(req.params.wallet);
    if (!isAddress(raw)) return void res.status(400).json({ error: "invalid address" });
    const status = req.body?.status === "suspended" ? "suspended" : req.body?.status === "active" ? "active" : null;
    if (!status) return void res.status(400).json({ error: "invalid status", message: "Set status to active or suspended." });
    const wallet = getAddress(raw);
    if (status === "suspended" && config.superAdmins.has(wallet.toLowerCase())) {
      return void res.status(400).json({ error: "invalid status", message: "A program admin can’t be suspended." });
    }
    const existing = await getOrganizer(db, wallet);
    await upsertOrganizer(db, wallet, now(), status);
    if (status === "suspended") {
      // Sessions stay until they expire; status is checked on each request.
    }
    const row = await getOrganizer(db, wallet) ?? { wallet: wallet.toLowerCase(), status, createdAt: existing?.createdAt ?? now() };
    res.json({ organizer: row });
  });
}

export function attachAuth(db: Db, config: Config, now: () => number) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    req.auth = (await resolveAuth(db, config, req, now())) ?? undefined;
    next();
  };
}

function unauthorized(res: Response) {
  return res.status(401).json({ error: "sign in required", message: "Sign in with your wallet to manage campaigns." });
}

function forbidden(res: Response, message = "You don’t have access to this.") {
  return res.status(403).json({ error: "forbidden", message });
}

export function requireOrganizer(db: Db, config: Config, now: () => number) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const auth = req.auth ?? (await resolveAuth(db, config, req, now()));
    req.auth = auth ?? undefined;
    if (!auth) return void unauthorized(res);
    if (auth.via === "session" && auth.status === "suspended") {
      return void res.status(403).json({ error: "suspended", message: "This account has been suspended." });
    }
    next();
  };
}

export function requireSuperAdmin(db: Db, config: Config, now: () => number) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const auth = req.auth ?? (await resolveAuth(db, config, req, now()));
    req.auth = auth ?? undefined;
    if (!auth) return void unauthorized(res);
    if (auth.role !== "superadmin") return void forbidden(res, "This action is limited to program admins.");
    next();
  };
}

export function canManageCampaign(auth: AuthContext | undefined, ownerWallet: string | null | undefined): boolean {
  if (!auth) return false;
  if (auth.role === "superadmin") return true;
  if (!auth.wallet || !ownerWallet) return false;
  return auth.wallet.toLowerCase() === ownerWallet.toLowerCase();
}

export function requireCampaignOwner(
  db: Db,
  config: Config,
  now: () => number,
  getOwner: (req: Request) => Promise<{ missing: true } | { ownerWallet: string | null }>,
) {
  const org = requireOrganizer(db, config, now);
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    let signedIn = false;
    await org(req, res, () => { signedIn = true; });
    if (!signedIn) return;
    const found = await getOwner(req);
    if ("missing" in found) return void res.status(404).json({ error: "not found", message: "This campaign was not found." });
    if (!canManageCampaign(req.auth, found.ownerWallet)) {
      return void forbidden(res, "You can only manage your own campaigns.");
    }
    next();
  };
}

export type { OrganizerRow };
