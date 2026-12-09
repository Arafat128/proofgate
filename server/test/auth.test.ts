import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  adminAuthorized,
  isLoopbackAddress,
  isLoopbackHost,
  loadConfig,
  publicConfig,
  resolveAdminAuth,
} from "../src/config.js";
import { getCampaign } from "../src/db.js";
import { ADMIN, campaignBody, makeApp } from "./helpers.js";

const tokenAuth = { Authorization: `Bearer ${ADMIN}` };

describe("admin auth policy", () => {
  it("treats 127.0.0.1, localhost, ::1 and IPv4-mapped IPv6 as loopback", () => {
    for (const a of ["127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1", "[::1]"]) {
      expect(isLoopbackAddress(a), a).toBe(true);
    }
    for (const a of ["127.0.0.1", "::1", "localhost", "[::1]"]) {
      expect(isLoopbackHost(a), a).toBe(true);
    }
    expect(isLoopbackAddress("8.8.8.8")).toBe(false);
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });

  it("defaults ADMIN_AUTH to local only when bound to loopback", () => {
    expect(resolveAdminAuth({ HOST: "127.0.0.1" })).toBe("local");
    expect(resolveAdminAuth({ HOST: "localhost" })).toBe("local");
    expect(resolveAdminAuth({ HOST: "0.0.0.0" })).toBe("token");
    expect(resolveAdminAuth({ HOST: "0.0.0.0", ADMIN_AUTH: "local" })).toBe("local");
    expect(resolveAdminAuth({ HOST: "127.0.0.1", ADMIN_AUTH: "token" })).toBe("token");
  });

  it("allows passwordless admin only in local mode from a loopback client", () => {
    const local = { adminAuth: "local" as const, adminToken: "secret" };
    const tok = { adminAuth: "token" as const, adminToken: "secret" };
    expect(adminAuthorized(local, { remoteAddress: "127.0.0.1", authorization: null })).toBe(true);
    expect(adminAuthorized(local, { remoteAddress: "::ffff:127.0.0.1", authorization: null })).toBe(true);
    expect(adminAuthorized(local, { remoteAddress: "8.8.8.8", authorization: null })).toBe(false);
    expect(adminAuthorized(local, { remoteAddress: "8.8.8.8", authorization: "Bearer secret" })).toBe(true);
    expect(adminAuthorized(tok, { remoteAddress: "127.0.0.1", authorization: null })).toBe(false);
    expect(adminAuthorized(tok, { remoteAddress: "127.0.0.1", authorization: "Bearer secret" })).toBe(true);
    expect(adminAuthorized(tok, { remoteAddress: "127.0.0.1", authorization: "Bearer nope" })).toBe(false);
  });

  it("does not require ADMIN_TOKEN when local auth is in effect; does when token auth is", () => {
    const local = loadConfig({ PROOFGATE_MODE: "mock", HOST: "127.0.0.1" } as NodeJS.ProcessEnv);
    expect(local.adminAuth).toBe("local");
    expect(publicConfig(local).ownerKeyRequired).toBe(false);

    const boundAll = loadConfig({
      PROOFGATE_MODE: "mock",
      HOST: "0.0.0.0",
      ADMIN_TOKEN: "a-real-token",
    } as NodeJS.ProcessEnv);
    expect(boundAll.adminAuth).toBe("token");
    expect(publicConfig(boundAll).ownerKeyRequired).toBe(false);
    expect(publicConfig(boundAll).auth).toBe("wallet");

    expect(() =>
      loadConfig({ PROOFGATE_MODE: "mock", HOST: "0.0.0.0" } as NodeJS.ProcessEnv),
    ).toThrow(/ADMIN_TOKEN/);
    expect(() =>
      loadConfig({ PROOFGATE_MODE: "mock", HOST: "127.0.0.1", ADMIN_AUTH: "token" } as NodeJS.ProcessEnv),
    ).toThrow(/ADMIN_TOKEN/);
  });
});

describe("local single-user mode (loopback, no token)", () => {
  it("advertises that no owner key is required", async () => {
    const { app, config } = makeApp({ ADMIN_AUTH: "local" });
    expect(config.adminAuth).toBe("local");
    const r = await request(app).get("/api/config");
    expect(r.status).toBe(200);
    expect(r.body.ownerKeyRequired).toBe(false);
    expect(r.body.adminAuth).toBe("local");
    expect(JSON.stringify(r.body)).not.toMatch(/secret|adminToken/i);
  });

  it("creates a campaign from localhost without an owner key", async () => {
    const { app } = makeApp({ ADMIN_AUTH: "local" });
    const r = await request(app).post("/api/campaigns").send(campaignBody());
    expect(r.status).toBe(201);
    expect(r.body.name).toBe("Test drop");
    expect(r.body.id).toBeTruthy();
  });

  it("deletes a campaign from localhost without an owner key", async () => {
    const { app, db } = makeApp({ ADMIN_AUTH: "local" });
    const created = await request(app).post("/api/campaigns").send(campaignBody());
    const id = created.body.id as string;
    expect((await request(app).delete(`/api/campaigns/${id}`)).status).toBe(200);
    expect((await request(app).get(`/api/campaigns/${id}`)).status).toBe(404);
    expect(await getCampaign(db, id)).toBeNull();
    expect((await request(app).delete(`/api/campaigns/${id}`)).status).toBe(404);
  });
});

describe("token mode (shared or public deploy)", () => {
  it("rejects missing or wrong keys and accepts the right one", async () => {
    const { app } = makeApp(); // helpers default to ADMIN_AUTH=token
    const cfg = (await request(app).get("/api/config")).body;
    expect(cfg.ownerKeyRequired).toBe(false);
    expect(cfg.auth).toBe("wallet");
    const noKey = await request(app).post("/api/campaigns").send(campaignBody());
    expect(noKey.status).toBe(401);
    expect(noKey.body.error).toBe("sign in required");
    expect(noKey.body.message).toMatch(/sign in with your wallet/i);
    expect(JSON.stringify(noKey.body)).not.toMatch(/ADMIN_TOKEN|\.env|C:\\Users|localhost/i);
    expect((await request(app).post("/api/campaigns").set({ Authorization: "Bearer nope" }).send(campaignBody())).status).toBe(401);
    expect((await request(app).post("/api/campaigns").set(tokenAuth).send(campaignBody())).status).toBe(201);
  });

  it("still requires a session or emergency token to delete in token mode", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(tokenAuth).send(campaignBody())).body.id as string;
    expect((await request(app).delete(`/api/campaigns/${id}`)).status).toBe(401);
    expect((await request(app).delete(`/api/campaigns/${id}`).set(tokenAuth)).status).toBe(200);
  });
});
