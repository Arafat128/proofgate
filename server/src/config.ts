import { z } from "zod";
import { isAddress, getAddress } from "viem";
import { bearerMatches, publicRpcUrl } from "./security.js";

const Env = z.object({
  PROOFGATE_MODE: z.enum(["live", "mock"]).default("live"),
  PRIMUS_APP_ID: z.string().optional(),
  PRIMUS_APP_SECRET: z.string().optional(),
  PORT: z.coerce.number().default(8787),
  /** Bind address. Defaults to 0.0.0.0 on Render (RENDER is set there), 127.0.0.1 elsewhere. */
  HOST: z.string().default(process.env.RENDER ? "0.0.0.0" : "127.0.0.1"),
  ADMIN_TOKEN: z.string().optional(),
  /** local = no token when the caller is on loopback; token = always require ADMIN_TOKEN. */
  ADMIN_AUTH: z.enum(["local", "token"]).optional(),
  SQLITE_PATH: z.string().default("./data/proofgate.sqlite"),
  /** Postgres connection string (Neon pooled, sslmode=require). When set it replaces SQLITE_PATH. */
  DATABASE_URL: z.string().optional(),
  /** Express "trust proxy" value (hop count such as 1). Set to 1 behind Render so rate limits see the real client IP. */
  TRUST_PROXY: z.string().optional(),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  CHAIN_ID: z.coerce.number().default(97),
  BSC_TESTNET_RPC: z.string().default("https://bsc-testnet-rpc.publicnode.com"),
  PRIMUS_VERIFIER_ADDRESS: z.string().default("0xBc074EbE6D39A97Fb35726832300a950e2D94324"),
  PROOFGATE_CONTRACT_ADDRESS: z.string().optional(),
  /** Server-side close/schedule of published lists. Never logged or exposed. */
  DEPLOYER_PRIVATE_KEY: z.string().optional(),
  /** Public DevHub template UUID for Follow @handle on X. Not a secret. Defaults to the Lab Master 'X Follow Account' template. */
  X_FOLLOW_TEMPLATE_ID: z.string().optional().default("a3e54876-7876-4ec5-a733-8f3594d6f582"),
  /** Comma-separated wallets that can manage every campaign and the template inbox. */
  SUPER_ADMINS: z.string().optional().default(""),
});

export type AdminAuth = "local" | "token";

export type Config = z.infer<typeof Env> & { adminToken: string; adminAuth: AdminAuth; superAdmins: Set<string> };

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "::1" || h === "localhost" || h === "0:0:0:0:0:0:0:1";
}

/** Accepts IPv4/IPv6 loopback, including IPv4-mapped IPv6 (`::ffff:127.0.0.1`). */
export function isLoopbackAddress(addr?: string | null): boolean {
  if (!addr) return false;
  const a = addr.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = a.startsWith("::ffff:") ? a.slice("::ffff:".length) : a;
  return v4 === "127.0.0.1" || a === "::1" || a === "localhost" || a === "0:0:0:0:0:0:0:1" || a === "127.0.0.1";
}

/**
 * Explicit ADMIN_AUTH wins. Otherwise: local only when the server is bound to loopback;
 * binding 0.0.0.0 / a public address defaults to token (shared or public deploy).
 */
export function resolveAdminAuth(input: { ADMIN_AUTH?: AdminAuth; HOST?: string }): AdminAuth {
  if (input.ADMIN_AUTH === "local" || input.ADMIN_AUTH === "token") return input.ADMIN_AUTH;
  return isLoopbackHost(input.HOST ?? "127.0.0.1") ? "local" : "token";
}

/** Passwordless admin: ADMIN_AUTH=local and the TCP peer is on this machine. */
export function allowLocalAdmin(config: Pick<Config, "adminAuth">, remoteAddress?: string | null): boolean {
  return config.adminAuth === "local" && isLoopbackAddress(remoteAddress);
}

export function adminAuthorized(
  config: Pick<Config, "adminAuth" | "adminToken">,
  opts: { remoteAddress?: string | null; authorization?: string | null; forwarded?: boolean },
): boolean {
  // Requests that arrived through a reverse proxy can look like loopback to Express.
  // Never treat those as passwordless admin, even if ADMIN_AUTH=local.
  if (!opts.forwarded && allowLocalAdmin(config, opts.remoteAddress)) return true;
  const expected = config.adminToken;
  if (!expected) return false;
  return bearerMatches(expected, opts.authorization);
}

export function parseSuperAdmins(raw?: string): Set<string> {
  const out = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const v = part.trim();
    if (v && isAddress(v)) out.add(getAddress(v).toLowerCase());
  }
  return out;
}

/** Reads env. Never logs or returns PRIMUS_APP_SECRET. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  const adminAuth = resolveAdminAuth(e);
  if (e.PROOFGATE_MODE === "live") {
    const missing = ["PRIMUS_APP_ID", "PRIMUS_APP_SECRET"].filter((k) => !env[k]);
    if (missing.length) {
      throw new Error(
        `Missing ${missing.join(", ")}. Create a project in Primus DevHub and set them in .env (or run with PROOFGATE_MODE=mock for local dev).`,
      );
    }
  }
  const adminToken = e.ADMIN_TOKEN ?? "";
  const tokenMissing = !adminToken || adminToken === "change-me";
  if (tokenMissing && adminAuth === "token") {
    throw new Error("Set ADMIN_TOKEN to a long random value in .env (required when ADMIN_AUTH=token or the server is not bound to localhost).");
  }
  return { ...e, adminAuth, adminToken: adminToken || "dev-admin", superAdmins: parseSuperAdmins(e.SUPER_ADMINS) };
}


function isFollowTemplateId(id?: string): string | null {
  const v = (id ?? "").trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
}

/** Safe-to-publish subset. */
export function publicConfig(c: Config) {
  return {
    mode: c.PROOFGATE_MODE,
    appId: c.PRIMUS_APP_ID ?? "mock-app",
    chainId: c.CHAIN_ID,
    rpcUrl: publicRpcUrl(c.BSC_TESTNET_RPC),
    primusVerifier: c.PRIMUS_VERIFIER_ADDRESS,
    proofGateAddress: c.PROOFGATE_CONTRACT_ADDRESS ?? null,
    adminAuth: c.adminAuth,
    /** Always false: organizers sign in with a wallet. Kept so older clients don’t show a key field. */
    ownerKeyRequired: false,
    auth: "wallet" as const,
    /** Public DevHub template id for Follow @handle, or null if not configured yet. */
    xFollowTemplateId: isFollowTemplateId(c.X_FOLLOW_TEMPLATE_ID),
  };
}
