// Regression: POST /sybil-report must not record a contract-side block that the server never observed.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, makeApp, SAMPLE, campaignBody } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("W2 sybil-report only records attempts the server already saw", () => {
  it("rejects a made-up report with no prior server-side block", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
    const s = await request(app).post(`/api/campaigns/${id}/rules/0/sybil-report`).send({ address: BOB, existingWallet: ALICE, accountHash: "0x" + "22".repeat(32) });
    expect(s.status).toBe(409);
    const res = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(res.body.sybil).toHaveLength(0);
  });

  it("still records a contract rejection that follows a real server-side block", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const { binanceAtt } = await import("./helpers.js");
    await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
    const blocked = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAtt(BOB, "uid-1") });
    expect(blocked.status).toBe(422);
    const s = await request(app).post(`/api/campaigns/${id}/rules/0/sybil-report`).send({ address: BOB, txHash: "0x" + "33".repeat(32) });
    expect(s.status).toBe(201);
  });
});
