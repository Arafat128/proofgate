// Regression (W4-3): default PRIMUS_VERIFIER_ADDRESS must be the current PrimusZKTLSLite verifier,
// not the superseded official Primus proxy that rejects SDK 0.3.15 proofs (docs/runbook.md).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const ROOT = process.env.PG_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const CURRENT = "0x094cf04c4e59f30773ffec1bb467f92b8d5904ad";
const STALE = "0xbc074ebe6d39a97fb35726832300a950e2d94324";

describe("default Primus verifier address", () => {
  it("loadConfig without PRIMUS_VERIFIER_ADDRESS reports the current verifier", async () => {
    const { loadConfig, publicConfig } = await import(join(ROOT, "server/src/config.ts"));
    const cfg = loadConfig({ PROOFGATE_MODE: "mock", ADMIN_AUTH: "local", HOST: "127.0.0.1" } as NodeJS.ProcessEnv);
    const v = String(publicConfig(cfg).primusVerifier).toLowerCase();
    expect(v).not.toBe(STALE);
    expect(v).toBe(CURRENT);
  });

  it("default matches the verifier in .env.example", async () => {
    const { loadConfig } = await import(join(ROOT, "server/src/config.ts"));
    const example = readFileSync(join(ROOT, ".env.example"), "utf8").match(/^PRIMUS_VERIFIER_ADDRESS=(\S+)/m)?.[1]?.toLowerCase();
    const cfg = loadConfig({ PROOFGATE_MODE: "mock", ADMIN_AUTH: "local", HOST: "127.0.0.1" } as NodeJS.ProcessEnv);
    expect(String(cfg.PRIMUS_VERIFIER_ADDRESS).toLowerCase()).toBe(example);
  });
});
