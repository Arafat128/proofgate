import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminAuthorized, publicConfig, loadConfig } from "../src/config.js";
import { campaignCount, openDb, snapshotDatabase } from "../src/db.js";
import { bearerMatches, hasForwardedHeaders, parseCorsOrigins, publicRpcUrl, attestationSize, MAX_ATTESTATION_BYTES } from "../src/security.js";
import { ADMIN, ALICE, campaignBody, makeApp, SAMPLE } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("security helpers", () => {
  it("compares bearer tokens in a timing-safe way", () => {
    expect(bearerMatches("secret-token", "Bearer secret-token")).toBe(true);
    expect(bearerMatches("secret-token", "Bearer other-token")).toBe(false);
    expect(bearerMatches("secret-token", "secret-token")).toBe(false);
    expect(bearerMatches("secret-token", "Bearer secret-token ")).toBe(false);
    expect(bearerMatches("", "Bearer ")).toBe(false);
  });

  it("strips credentials and key-like query params from RPC URLs", () => {
    expect(publicRpcUrl("https://user:pass@rpc.example/path?apiKey=abcd&foo=1")).toBe("https://rpc.example/path?foo=1");
    expect(publicRpcUrl("https://bsc-testnet-rpc.publicnode.com")).toBe("https://bsc-testnet-rpc.publicnode.com/");
    expect(publicRpcUrl("not a url")).toBe("");
  });

  it("exposes a redacted rpcUrl on the public config", () => {
    const c = loadConfig({
      PROOFGATE_MODE: "mock",
      ADMIN_AUTH: "local",
      HOST: "127.0.0.1",
      BSC_TESTNET_RPC: "https://user:secret@rpc.example/?apikey=abc",
    } as NodeJS.ProcessEnv);
    const pub = publicConfig(c);
    expect(JSON.stringify(pub)).not.toMatch(/secret|apikey=abc|user:/i);
    expect(pub.rpcUrl).toBe("https://rpc.example/");
  });

  it("rejects a wildcard CORS origin and keeps explicit ones", () => {
    expect(parseCorsOrigins("*")).toEqual(["http://localhost:3000"]);
    expect(parseCorsOrigins("https://app.example, * , https://admin.example")).toEqual([
      "https://app.example",
      "https://admin.example",
    ]);
  });

  it("detects forwarded proxy headers", () => {
    expect(hasForwardedHeaders({ headers: {} })).toBe(false);
    expect(hasForwardedHeaders({ headers: { "x-forwarded-for": "1.2.3.4" } })).toBe(true);
    expect(hasForwardedHeaders({ headers: { forwarded: "for=1.2.3.4" } })).toBe(true);
  });

  it("does not grant passwordless admin to a proxied request even on loopback", () => {
    const cfg = { adminAuth: "local" as const, adminToken: "secret" };
    expect(adminAuthorized(cfg, { remoteAddress: "127.0.0.1", authorization: null })).toBe(true);
    expect(adminAuthorized(cfg, { remoteAddress: "127.0.0.1", authorization: null, forwarded: true })).toBe(false);
    expect(adminAuthorized(cfg, { remoteAddress: "127.0.0.1", authorization: "Bearer secret", forwarded: true })).toBe(true);
  });
});

describe("API headers, size limits, and rate limits", () => {
  it("sends security headers and hides X-Powered-By", async () => {
    const { app } = makeApp();
    const r = await request(app).get("/api/health");
    expect(r.status).toBe(200);
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["x-frame-options"]).toBe("DENY");
    expect(r.headers["content-security-policy"]).toMatch(/frame-ancestors 'none'/);
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
    expect(r.headers["x-powered-by"]).toBeUndefined();
  });

  it("returns 400 (not 500) for malformed JSON", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const r = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .set("content-type", "application/json")
      .send("{not-json");
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("invalid json");
  });

  it("rejects an oversized attestation before verification", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const huge = { ...SAMPLE, data: "x".repeat(MAX_ATTESTATION_BYTES + 10) };
    expect(attestationSize(huge)).toBeGreaterThan(MAX_ATTESTATION_BYTES);
    const r = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: huge });
    expect(r.status).toBe(413);
    expect(r.body.error).toBe("attestation too large");
  });

  it("rate-limits proof submissions", async () => {
    const { app } = makeApp();
    // Tight limits, bypassing the test default of 100.
    const { createApp } = await import("../src/app.js");
    const { openDb } = await import("../src/db.js");
    const { createMockPrimus } = await import("../src/primus.js");
    const { loadConfig } = await import("../src/config.js");
    const { ADMIN: token, NOW_MS, testDb } = await import("./helpers.js");
    const config = loadConfig({ PROOFGATE_MODE: "mock", ADMIN_TOKEN: token, ADMIN_AUTH: "token", HOST: "127.0.0.1" } as NodeJS.ProcessEnv);
    const tight = createApp({
      db: testDb(),
      primus: createMockPrimus(),
      config,
      now: () => NOW_MS,
      requestLimit: { max: 2, windowMs: 60_000, minIntervalMs: 0 },
    });
    const id = (await request(tight).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const body = { address: ALICE, attestation: { not: "an attestation" } };
    expect((await request(tight).post(`/api/campaigns/${id}/rules/0/submit`).send(body)).status).not.toBe(429);
    expect((await request(tight).post(`/api/campaigns/${id}/rules/0/submit`).send(body)).status).not.toBe(429);
    const third = await request(tight).post(`/api/campaigns/${id}/rules/0/submit`).send(body);
    expect(third.status).toBe(429);
    expect(third.body.error).toBe("too many requests");
    expect(third.headers["retry-after"]).toBeTruthy();
  });

  it("does not allow a proxied localhost request to create a campaign without a token", async () => {
    const { app } = makeApp({ ADMIN_AUTH: "local" });
    const noKey = await request(app).post("/api/campaigns").set({ "X-Forwarded-For": "8.8.8.8" }).send(campaignBody());
    expect(noKey.status).toBe(401);
    const withKey = await request(app).post("/api/campaigns").set({ "X-Forwarded-For": "8.8.8.8", ...auth }).send(campaignBody());
    expect(withKey.status).toBe(201);
  });
});

describe("claimed transaction recording", () => {
  it("rejects a claimed tx when there is no verified proof, and will not overwrite a different hash", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const txA = "0x" + "ab".repeat(32);
    const txB = "0x" + "cd".repeat(32);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/claimed`).send({ address: ALICE, txHash: txA })).status).toBe(404);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE })).status).toBe(200);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/claimed`).send({ address: ALICE, txHash: txA })).status).toBe(200);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/claimed`).send({ address: ALICE, txHash: txA })).status).toBe(200);
    const clash = await request(app).post(`/api/campaigns/${id}/rules/0/claimed`).send({ address: ALICE, txHash: txB });
    expect(clash.status).toBe(409);
  });
});

describe("database snapshots", () => {
  it("does not wipe campaigns on open, and writes a snapshot while leaving the live file in place", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pg-db-"));
    const path = join(dir, "proofgate.sqlite");
    try {
      const db = openDb(path);
      expect(await campaignCount(db)).toBe(0);
      await db.prepare(
        "INSERT INTO campaigns (id, name, description, max_age_seconds, start_time, end_time, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "Keep me", "", 3600, 0, 0, Date.now());
      expect(await campaignCount(db)).toBe(1);
      const dest = await snapshotDatabase(db, path, "test");
      expect(dest).toBeTruthy();
      const reopened = openDb(path);
      expect(await campaignCount(reopened)).toBe(1);
      expect(readdirSync(join(dir, "backups")).some((f) => f.endsWith(".sqlite"))).toBe(true);
      expect(readFileSync(dest!, { flag: "r" }).length).toBeGreaterThan(0);
      await reopened.close();
      await db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("public error messages", () => {
  it("does not leak Zod issues on invalid campaign create", async () => {
    const { app } = makeApp();
    const r = await request(app).post("/api/campaigns").set(auth).send({ name: 1 });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("invalid campaign");
    expect(r.body.issues).toBeUndefined();
    expect(r.body.message).toMatch(/check the form|check the \w+ field/i);
    expect(JSON.stringify(r.body)).not.toMatch(/ADMIN_TOKEN|\.env|C:\\Users|localhost|zod/i);
  });

  it("asks the organizer to sign in without revealing server setup", async () => {
    const { app } = makeApp();
    const r = await request(app).post("/api/campaigns").send(campaignBody());
    expect(r.status).toBe(401);
    expect(r.body.message).toBe("Sign in with your wallet to manage campaigns.");
    expect(JSON.stringify(r.body)).not.toMatch(/ADMIN_TOKEN|\.env|C:\\Users|localhost/i);
  });
});
