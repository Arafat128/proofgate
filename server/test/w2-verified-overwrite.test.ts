// Regression: a failed (or Sybil-blocked) resubmission must not erase an earlier verified proof.
// Imports are written for server/test/ (the runner copies this file there).
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, makeApp, SAMPLE, binanceAtt, campaignBody } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

async function setup() {
  const { app } = makeApp();
  const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
  const ok = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
  expect(ok.status).toBe(200);
  return { app, id };
}

async function aliceStatus(app: any, id: string) {
  const st = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
  return st.body.rules[0].status as string;
}

describe("W2 verified submission is not downgraded by a later failed submission", () => {
  it("a bad-signature resubmission for the same wallet keeps the verified status", async () => {
    const { app, id } = await setup();
    const bad = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: { ...SAMPLE, signatures: ["0xbad"] } });
    expect(bad.status).toBe(422);
    expect(await aliceStatus(app, id)).toBe("verified");
    const ex = await request(app).get(`/api/campaigns/${id}/export.csv`).set(auth);
    expect(ex.text.toLowerCase()).toContain(ALICE.toLowerCase());
  });

  it("a third party cannot free Alice's source account by posting a bad proof for Alice, so Bob cannot reuse it", async () => {
    const { app, id } = await setup();
    // Anyone can call submit with Alice's public address.
    await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: { ...SAMPLE, signatures: ["0xbad"] } });
    const bob = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAtt(BOB, "uid-1") });
    expect(bob.status).toBe(422);
    expect(JSON.stringify(bob.body.checks)).toContain("another wallet");
    const ex = await request(app).get(`/api/campaigns/${id}/export.csv`).set(auth);
    expect(ex.text.toLowerCase()).not.toContain(BOB.toLowerCase());
    expect(await aliceStatus(app, id)).toBe("verified");
  });

  it("a rejected row can still become verified later (normal retry keeps working)", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    const bad = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: { ...SAMPLE, signatures: ["0xbad"] } });
    expect(bad.status).toBe(422);
    const good = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
    expect(good.status).toBe(200);
    expect(await aliceStatus(app, id)).toBe("verified");
  });
});
