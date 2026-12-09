import request from "supertest";
import type { Express } from "express";
import type { PrivateKeyAccount } from "viem/accounts";
import { loadConfig } from "../src/config.js";
import { openDb, type Db } from "../src/db.js";
import { randomBytes } from "node:crypto";
import { createApp } from "../src/app.js";
import { createMockPrimus } from "../src/primus.js";
import { fingerprintOf, conditionsHashOf } from "../src/fingerprint.js";
import type { PrimusAttestation } from "../src/types.js";

/** In-memory SQLite by default; set TEST_DATABASE_URL to run against Postgres (one isolated schema per call). */
export function testDb(): Db {
  const url = process.env.TEST_DATABASE_URL;
  return url ? openDb(url, { schema: `t_${randomBytes(6).toString("hex")}` }) : openDb(":memory:");
}

export const NOW_MS = 1_800_000_000_000;
export const ALICE = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
export const BOB = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
export const ADMIN = "test-admin";

export const CONDITIONS = '[[{"field":"spotPnlRate","op":">","value":"0.1"}]]';

export function binanceAtt(recipient: string, userId: string, ageSeconds = 60, over: Partial<PrimusAttestation> = {}): PrimusAttestation {
  return {
    recipient,
    request: { url: "https://www.binance.com/bapi/binance-api/v1/private/pnl", header: "{}", method: "GET", body: "" },
    reponseResolve: [{ keyName: "spotPnlRate", parseType: "", parsePath: "$.data.cumulativeCurrMonth.spotPnlRate" }],
    data: JSON.stringify({ spotPnlRate: "true", userId }),
    attConditions: CONDITIONS,
    timestamp: NOW_MS - ageSeconds * 1000,
    additionParams: "",
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
    ...over,
  };
}

export const SAMPLE = binanceAtt(ALICE, "uid-1");
export const FP = fingerprintOf(SAMPLE);
export const CH = conditionsHashOf(CONDITIONS);

export function campaignBody(over: Record<string, unknown> = {}) {
  return {
    name: "Test drop",
    maxAgeSeconds: 3600,
    rules: [
      {
        kind: "binance_spot_pnl",
        label: "Binance spot PnL > 10%",
        templateId: "369e1db8-47c9-4dc6-85b5-037cd02d3383",
        attConditions: [[{ field: "spotPnlRate", op: ">", value: "0.1" }]],
        fingerprint: FP,
        conditionsHash: CH,
        passKey: "spotPnlRate",
        passValue: "true",
        sourceKey: "userId",
      },
    ],
    ...over,
  };
}

export function makeApp(env: Record<string, string> = {}) {
  const config = loadConfig({
    PROOFGATE_MODE: "mock",
    ADMIN_TOKEN: ADMIN,
    // Existing tests expect token auth. Opt in to passwordless local mode with { ADMIN_AUTH: "local" }.
    ADMIN_AUTH: "token",
    HOST: "127.0.0.1",
    ...env,
  } as NodeJS.ProcessEnv);
  const db = testDb();
  const app = createApp({ db, primus: createMockPrimus(), config, now: () => NOW_MS, requestLimit: { max: 100, minIntervalMs: 0 } });
  return { app, db, config };
}

export const SIWE_ORIGIN = "http://localhost:3000";

export function makeClock(start = NOW_MS) {
  let t = start;
  return {
    now: () => t,
    set: (n: number) => { t = n; },
    advance: (ms: number) => { t += ms; },
  };
}

export function makeAppAt(env: Record<string, string> = {}, clock: { now: () => number } = makeClock()) {
  const config = loadConfig({
    PROOFGATE_MODE: "mock",
    ADMIN_TOKEN: ADMIN,
    ADMIN_AUTH: "token",
    HOST: "127.0.0.1",
    ...env,
  } as NodeJS.ProcessEnv);
  const db = testDb();
  const app = createApp({ db, primus: createMockPrimus(), config, now: () => clock.now(), requestLimit: { max: 100, minIntervalMs: 0 } });
  return { app, db, config, clock };
}

export async function siweSignIn(app: Express, account: PrivateKeyAccount, origin = SIWE_ORIGIN) {
  const nonce = await request(app).post("/api/auth/nonce").set("Origin", origin).send({ address: account.address, origin });
  if (nonce.status !== 200) {
    throw new Error(`nonce failed: ${nonce.status} ${JSON.stringify(nonce.body)}`);
  }
  const signature = await account.signMessage({ message: nonce.body.message as string });
  const verify = await request(app).post("/api/auth/verify").send({ message: nonce.body.message, signature });
  if (verify.status !== 200) {
    throw new Error(`verify failed: ${verify.status} ${JSON.stringify(verify.body)}`);
  }
  const token = verify.body.token as string;
  return {
    token,
    wallet: verify.body.wallet as string,
    role: verify.body.role as "organizer" | "superadmin",
    expiresAt: verify.body.expiresAt as number,
    auth: { Authorization: `Bearer ${token}` },
  };
}
