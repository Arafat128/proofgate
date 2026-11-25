import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, CH, FP, binanceAtt, campaignBody, makeApp } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

const uncalibrated = () => {
  const b = campaignBody();
  const r = b.rules[0] as Record<string, unknown>;
  for (const k of ["fingerprint", "conditionsHash", "passKey", "passValue"]) r[k] = null;
  return b;
};

describe("step 4/5: calibration, debug panel, on-chain args", () => {
  it("uncalibrated rules block on-chain args until calibrated from a real attestation", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(uncalibrated())).body.id;
    expect((await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth)).status).toBe(409);

    const cal = await request(app).post(`/api/campaigns/${id}/rules/0/calibrate`).set(auth).send({ attestation: binanceAtt(ALICE, "uid-1"), passKey: "spotPnlRate" });
    expect(cal.status).toBe(200);
    expect(cal.body.calibration.fingerprint).toBe(FP);
    expect(cal.body.calibration.conditionsHash).toBe(CH);
    expect(cal.body.calibration.passValue).toBe("true");

    const args = await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth);
    expect(args.status).toBe(200);
    expect(args.body.args.rules[0].fingerprint).toBe(FP);
    expect(args.body.args.rules[0].sourceKey).toBe("userId");
    expect(args.body.args.maxAge).toBe(3600);
  });

  it("calibration rejects keys that are not in the attestation data and non-attestations", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(uncalibrated())).body.id;
    const bad = await request(app).post(`/api/campaigns/${id}/rules/0/calibrate`).set(auth).send({ attestation: binanceAtt(ALICE, "u"), sourceKey: "nope" });
    expect(bad.status).toBe(400);
    expect(bad.body.dataKeys).toEqual(["spotPnlRate", "userId"]);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/calibrate`).set(auth).send({ attestation: { x: 1 } })).status).toBe(400);
  });

  it("requires a sourceKey somewhere for on-chain args (anti-Sybil)", async () => {
    const { app } = makeApp();
    const b = campaignBody();
    (b.rules[0] as Record<string, unknown>).sourceKey = null;
    const id = (await request(app).post("/api/campaigns").set(auth).send(b)).body.id;
    expect((await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth)).status).toBe(409);
  });

  it("all calibration endpoints are admin-only", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id;
    for (const [m, u] of [
      ["post", `/api/campaigns/${id}/rules/0/calibrate`],
      ["post", "/api/debug/inspect"],
      ["get", `/api/campaigns/${id}/onchain-args`],
      ["post", `/api/campaigns/${id}/link`],
    ] as const) {
      expect((await request(app)[m](u).send({})).status, u).toBe(401);
    }
  });

  it("debug panel explains an attestation and which checks fail", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id;
    const r = await request(app).post("/api/debug/inspect").set(auth).send({
      attestation: binanceAtt(ALICE, "uid-1", 60, { recipient: BOB }), campaignId: id, ruleIdx: 0,
    });
    expect(r.status).toBe(200);
    expect(r.body.fingerprint).toBe(FP);
    expect(r.body.timestamp.unit).toBe("ms");
    expect(r.body.signatureValid).toBe(true);
    expect(r.body.dataKeys).toEqual(["spotPnlRate", "userId"]);
    expect(r.body.wouldPass).toBe(true); // checks are run against att.recipient
  });

  it("links the on-chain campaign id", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id;
    expect((await request(app).post(`/api/campaigns/${id}/link`).set(auth).send({ chainCampaignId: 3 })).status).toBe(200);
    expect((await request(app).get(`/api/campaigns/${id}`)).body.chainCampaignId).toBe(3);
  });
});
