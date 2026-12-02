import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, binanceAtt, campaignBody, makeApp } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

async function setup(body = campaignBody()) {
  const t = makeApp();
  const r = await request(t.app).post("/api/campaigns").set(auth).send(body);
  expect(r.status).toBe(201);
  return { ...t, id: r.body.id as string };
}

describe("campaign API", () => {
  it("requires the admin token to create campaigns", async () => {
    const { app } = makeApp();
    expect((await request(app).post("/api/campaigns").send(campaignBody())).status).toBe(401);
    expect((await request(app).post("/api/campaigns").set({ Authorization: "Bearer nope" }).send(campaignBody())).status).toBe(401);
  });

  it("validates input", async () => {
    const { app } = makeApp();
    const r = await request(app).post("/api/campaigns").set(auth).send({ name: "x", rules: [] });
    expect(r.status).toBe(400);
  });

  it("creates and reads back a campaign with rules", async () => {
    const { app, id } = await setup();
    const r = await request(app).get(`/api/campaigns/${id}`);
    expect(r.status).toBe(200);
    expect(r.body.rules).toHaveLength(1);
    expect(r.body.rules[0].sourceKey).toBe("userId");
  });

  it("never exposes secrets in /api/config", async () => {
    const { app } = makeApp();
    const r = await request(app).get("/api/config");
    expect(JSON.stringify(r.body)).not.toMatch(/secret/i);
  });
});

describe("step 1: one rule end to end (mock Primus)", () => {
  it("signs a server-built request for the right template + wallet", async () => {
    const { app, id } = await setup();
    const r = await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE });
    expect(r.status).toBe(200);
    const signed = JSON.parse(r.body.signedRequest);
    expect(signed.attRequest.attTemplateID).toBe("369e1db8-47c9-4dc6-85b5-037cd02d3383");
    expect(signed.attRequest.attConditions).toEqual([[{ field: "spotPnlRate", op: ">", value: "0.1" }]]);
    expect(signed.attRequest.userAddress.toLowerCase()).toBe(ALICE.toLowerCase());
  });

  it("rejects bad addresses and unknown rules for signing", async () => {
    const { app, id } = await setup();
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: "nope" })).status).toBe(400);
    expect((await request(app).post(`/api/campaigns/${id}/rules/9/request`).send({ address: ALICE })).status).toBe(404);
  });

  it("accepts a valid attestation and marks the wallet eligible off-chain", async () => {
    const { app, id } = await setup();
    const r = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAtt(ALICE, "uid-1") });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const s = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
    expect(s.body.eligibleOffchain).toBe(true);
  });

  it.each([
    ["bad proof signature", { signatures: ["0xbad"] }, "Proof signature"],
    ["wrong recipient", { recipient: BOB }, "Proof is for this wallet"],
    ["stale", { timestamp: 1_800_000_000_000 - 2 * 3600 * 1000 }, "Proof is recent enough"],
    ["future", { timestamp: 1_800_000_000_000 + 3600 * 1000 }, "Proof time is valid"],
    ["wrong url", { request: { url: "https://evil.example", header: "{}", method: "GET", body: "" } }, "Matches this requirement"],
    ["weaker conditions", { attConditions: '[[{"field":"spotPnlRate","op":">","value":"-1"}]]' }, "Matches campaign conditions"],
    ["condition false", { data: JSON.stringify({ spotPnlRate: "false", userId: "u" }) }, "The required result is present"],
    ["no source id", { data: JSON.stringify({ spotPnlRate: "true" }) }, "Account identifier is present"],
  ])("rejects: %s", async (_n, over, expectedCheck) => {
    const { app, id } = await setup();
    const r = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: ALICE, attestation: binanceAtt(ALICE, "uid-1", 60, over as never) });
    expect(r.status).toBe(422);
    const failed = r.body.checks.filter((c: { ok: boolean }) => !c.ok).map((c: { name: string }) => c.name).join("|");
    expect(failed).toContain(expectedCheck);
    const s = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
    expect(s.body.eligibleOffchain).toBe(false);
  });

  it("blocks the same source account on a second wallet (anti-Sybil mirror)", async () => {
    const { app, id } = await setup();
    await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAtt(ALICE, "uid-1") });
    const r = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAtt(BOB, "uid-1") });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body.checks)).toContain("another wallet");
    // a different account on a different wallet is fine
    const ok = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAtt(BOB, "uid-2") });
    expect(ok.status).toBe(200);
  });

  it("refuses to sign for an inactive campaign", async () => {
    const { app, id } = await setup(campaignBody({ endTime: 1000, startTime: 10 }) as never);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE })).status).toBe(409);
  });
});
