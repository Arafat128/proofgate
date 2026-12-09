import request from "supertest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { NONCE_TTL_MS, SIWE_STATEMENT, parseSiweMessage } from "../src/siwe.js";
import { SESSION_TTL_MS } from "../src/auth.js";
import { upsertOrganizer } from "../src/db.js";
import { ADMIN, SIWE_ORIGIN, campaignBody, makeApp, makeAppAt, makeClock, siweSignIn } from "./helpers.js";

function account() {
  return privateKeyToAccount(generatePrivateKey());
}

describe("SIWE message helpers", () => {
  it("round-trips a well-formed EIP-4361 message", () => {
    const msg = `localhost:3000 wants you to sign in with your Ethereum account:
0x70997970C51812dc3A010C7d01b50e0d17dc79C8

${SIWE_STATEMENT}

URI: http://localhost:3000
Version: 1
Chain ID: 97
Nonce: abcdef0123456789
Issued At: 2026-01-01T00:00:00.000Z
Expiration Time: 2026-01-01T00:10:00.000Z`;
    const fields = parseSiweMessage(msg);
    expect(fields?.domain).toBe("localhost:3000");
    expect(fields?.chainId).toBe(97);
    expect(fields?.nonce).toBe("abcdef0123456789");
    expect(fields?.statement).toBe(SIWE_STATEMENT);
  });

  it("rejects a malformed message", () => {
    expect(parseSiweMessage("not a siwe message")).toBeNull();
  });
});

describe("SIWE auth", () => {
  it("issues a single-use nonce, verifies a signature, and returns a session", async () => {
    const { app } = makeApp();
    const a = account();
    const session = await siweSignIn(app, a);
    expect(session.token.startsWith("pg1_")).toBe(true);
    expect(session.wallet.toLowerCase()).toBe(a.address.toLowerCase());
    expect(session.role).toBe("organizer");
    const me = await request(app).get("/api/auth/me").set(session.auth);
    expect(me.status).toBe(200);
    expect(me.body.wallet.toLowerCase()).toBe(a.address.toLowerCase());
    expect(me.body.role).toBe("organizer");
    expect(me.body.via).toBe("session");
  });

  it("rejects a replayed nonce", async () => {
    const { app } = makeApp();
    const a = account();
    const nonce = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
    const signature = await a.signMessage({ message: nonce.body.message as string });
    const first = await request(app).post("/api/auth/verify").send({ message: nonce.body.message, signature });
    expect(first.status).toBe(200);
    const replay = await request(app).post("/api/auth/verify").send({ message: nonce.body.message, signature });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe("nonce reused");
  });

  it("rejects an expired nonce", async () => {
    const clock = makeClock();
    const { app } = makeAppAt({}, clock);
    const a = account();
    const nonce = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
    expect(nonce.status).toBe(200);
    clock.advance(NONCE_TTL_MS + 1);
    const signature = await a.signMessage({ message: nonce.body.message as string });
    const verify = await request(app).post("/api/auth/verify").send({ message: nonce.body.message, signature });
    expect(verify.status).toBe(400);
    expect(verify.body.error).toBe("expired");
  });

  it("rejects a disallowed origin and a tampered domain or chain id", async () => {
    const { app } = makeApp();
    const a = account();
    const evil = await request(app).post("/api/auth/nonce").set("Origin", "https://evil.example").send({ address: a.address, origin: "https://evil.example" });
    expect(evil.status).toBe(400);
    expect(evil.body.error).toBe("invalid origin");

    const nonce = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
    const domainTamper = (nonce.body.message as string).replace("localhost:3000 wants you", "evil.example wants you");
    const sig1 = await a.signMessage({ message: domainTamper });
    const badDomain = await request(app).post("/api/auth/verify").send({ message: domainTamper, signature: sig1 });
    expect(badDomain.status).toBe(400);
    expect(badDomain.body.error).toBe("invalid domain");

    const chainTamper = (nonce.body.message as string).replace("Chain ID: 97", "Chain ID: 1");
    const sig2 = await a.signMessage({ message: chainTamper });
    const badChain = await request(app).post("/api/auth/verify").send({ message: chainTamper, signature: sig2 });
    expect(badChain.status).toBe(400);
    expect(badChain.body.error).toBe("wrong network");
  });

  it("rejects a signature from a different wallet", async () => {
    const { app } = makeApp();
    const a = account();
    const b = account();
    const nonce = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
    const signature = await b.signMessage({ message: nonce.body.message as string });
    const verify = await request(app).post("/api/auth/verify").send({ message: nonce.body.message, signature });
    expect(verify.status).toBe(401);
    expect(verify.body.error).toBe("invalid signature");
  });

  it("rate-limits nonce and verify", async () => {
    const { app } = makeApp();
    const a = account();
    let limited = 0;
    for (let i = 0; i < 12; i++) {
      const r = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);

    const { app: app2 } = makeApp();
    const nonce = await request(app2).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: a.address, origin: SIWE_ORIGIN });
    const signature = await a.signMessage({ message: nonce.body.message as string });
    limited = 0;
    for (let i = 0; i < 12; i++) {
      const r = await request(app2).post("/api/auth/verify").send({ message: "not-siwe", signature });
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
  });

  it("expires a session and honors logout", async () => {
    const clock = makeClock();
    const { app } = makeAppAt({}, clock);
    const a = account();
    const session = await siweSignIn(app, a);
    expect((await request(app).get("/api/auth/me").set(session.auth)).status).toBe(200);

    const out = await request(app).post("/api/auth/logout").set(session.auth);
    expect(out.status).toBe(200);
    expect((await request(app).get("/api/auth/me").set(session.auth)).status).toBe(401);

    const session2 = await siweSignIn(app, a);
    clock.advance(SESSION_TTL_MS + 1);
    expect((await request(app).get("/api/auth/me").set(session2.auth)).status).toBe(401);
  });

  it("marks a SUPER_ADMINS wallet as program admin", async () => {
    const a = account();
    const { app } = makeApp({ SUPER_ADMINS: a.address });
    const session = await siweSignIn(app, a);
    expect(session.role).toBe("superadmin");
    const me = await request(app).get("/api/auth/me").set(session.auth);
    expect(me.body.role).toBe("superadmin");
  });

  it("rejects a suspended organizer and lets a program admin reinstate them", async () => {
    const org = account();
    const admin = account();
    const { app, db } = makeApp({ SUPER_ADMINS: admin.address });
    const first = await siweSignIn(app, org);
    expect(first.role).toBe("organizer");
    await upsertOrganizer(db, org.address, Date.now(), "suspended");
    const blocked = await request(app).post("/api/campaigns").set(first.auth).send(campaignBody());
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe("suspended");

    const again = await request(app).post("/api/auth/nonce").set("Origin", SIWE_ORIGIN).send({ address: org.address, origin: SIWE_ORIGIN });
    const signature = await org.signMessage({ message: again.body.message as string });
    const verify = await request(app).post("/api/auth/verify").send({ message: again.body.message, signature });
    expect(verify.status).toBe(403);
    expect(verify.body.error).toBe("suspended");

    const superSess = await siweSignIn(app, admin);
    const patch = await request(app).patch(`/api/admin/organizers/${org.address}`).set(superSess.auth).send({ status: "active" });
    expect(patch.status).toBe(200);
    const third = await siweSignIn(app, org);
    expect((await request(app).post("/api/campaigns").set(third.auth).send(campaignBody())).status).toBe(201);
  });

  it("does not allow suspending a program admin and keeps ADMIN_TOKEN as an emergency fallback", async () => {
    const admin = account();
    const { app } = makeApp({ SUPER_ADMINS: admin.address });
    const superSess = await siweSignIn(app, admin);
    const deny = await request(app).patch(`/api/admin/organizers/${admin.address}`).set(superSess.auth).send({ status: "suspended" });
    expect(deny.status).toBe(400);

    const emergency = await request(app).post("/api/campaigns").set({ Authorization: `Bearer ${ADMIN}` }).send(campaignBody());
    expect(emergency.status).toBe(201);
    const me = await request(app).get("/api/auth/me").set({ Authorization: `Bearer ${ADMIN}` });
    expect(me.body.role).toBe("superadmin");
    expect(me.body.via).toBe("admin-token");
  });
});
