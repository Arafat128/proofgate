import { z } from "zod";

const Env = z.object({
  PROOFGATE_MODE: z.enum(["live", "mock"]).default("live"),
  PRIMUS_APP_ID: z.string().optional(),
  PRIMUS_APP_SECRET: z.string().optional(),
  PORT: z.coerce.number().default(8787),
  ADMIN_TOKEN: z.string().optional(),
  SQLITE_PATH: z.string().default("./data/proofgate.sqlite"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  CHAIN_ID: z.coerce.number().default(97),
  BSC_TESTNET_RPC: z.string().default("https://bsc-testnet-rpc.publicnode.com"),
  PRIMUS_VERIFIER_ADDRESS: z.string().default("0xBc074EbE6D39A97Fb35726832300a950e2D94324"),
  PROOFGATE_CONTRACT_ADDRESS: z.string().optional(),
});

export type Config = z.infer<typeof Env> & { adminToken: string };

/** Reads env. Never logs or returns PRIMUS_APP_SECRET. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  if (e.PROOFGATE_MODE === "live") {
    const missing = ["PRIMUS_APP_ID", "PRIMUS_APP_SECRET"].filter((k) => !env[k]);
    if (missing.length) {
      throw new Error(
        `Missing ${missing.join(", ")}. Create a project in Primus DevHub and set them in .env (or run with PROOFGATE_MODE=mock for local dev).`,
      );
    }
  }
  const adminToken = e.ADMIN_TOKEN ?? "";
  if (!adminToken || adminToken === "change-me") {
    if (e.PROOFGATE_MODE === "live") throw new Error("Set ADMIN_TOKEN to a long random value in .env.");
  }
  return { ...e, adminToken: adminToken || "dev-admin" };
}

/** Safe-to-publish subset. */
export function publicConfig(c: Config) {
  return {
    mode: c.PROOFGATE_MODE,
    appId: c.PRIMUS_APP_ID ?? "mock-app",
    chainId: c.CHAIN_ID,
    rpcUrl: c.BSC_TESTNET_RPC,
    primusVerifier: c.PRIMUS_VERIFIER_ADDRESS,
    proofGateAddress: c.PROOFGATE_CONTRACT_ADDRESS ?? null,
  };
}
