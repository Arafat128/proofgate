import request from "supertest";
import { describe, expect, it } from "vitest";
import { BINANCE_ACCOUNT_CALIBRATION, X_ACCOUNT_CALIBRATION } from "../src/known-calibrations.js";
import { binanceAccountAtt, xAccountAtt } from "./fixtures/attestations.js";
import { classifyFailReason, redactAttestationForResults } from "../src/results.js";
import { ADMIN, ALICE, BOB, SAMPLE, campaignBody, makeApp } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("fail reason classification", () => {
  it("maps check names onto the public reason buckets", () => {
    expect(classifyFailReason("Matches this requirement")).toBe("wrong_template");
    expect(classifyFailReason("Proof is recent enough; Proof time is valid")).toBe("expired");
    expect(classifyFailReason("The required result is present")).toBe("condition_not_met");
    expect(classifyFailReason("Proof is for this wallet")).toBe("wrong_wallet");
    expect(classifyFailReason("Proof signature")).toBe("other");
  });
});

describe("attestation redaction", () => {
  it("strips user ids and leaves no personal values in the public fields", () => {
    const att = binanceAccountAtt(ALICE, "100000001");
    const { attestation, publicFields } = redactAttestationForResults(JSON.stringify(att));
    const blob = JSON.stringify({ attestation, publicFields });
    expect(blob).not.toContain("100000001");
    expect(JSON.stringify(publicFields)).toContain("[redacted]");
    expect(attestation?.signatures).toBeUndefined();
  });
});

describe("campaign results", () => {
  it("aggregates proofs, records a Sybil block, and never returns raw account ids", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "Binance list",
        rules: [{ kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId }],
      })
    ).body.id as string;

    expect((await request(app).post(`/api/campaigns/${id}/visit`)).status).toBe(200);
    expect((await request(app).post(`/api/campaigns/${id}/visit`)).status).toBe(200);

    const started = await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE });
    expect(started.status).toBe(200);

    const first = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: ALICE, attestation: binanceAccountAtt(ALICE, "100000001") });
    expect(first.status).toBe(200);

    const stolen = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: BOB, attestation: binanceAccountAtt(BOB, "100000001") });
    expect(stolen.status).toBe(422);

    const denied = await request(app).get(`/api/campaigns/${id}/results`);
    expect(denied.status).toBe(401);

    const results = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(results.status).toBe(200);
    expect(results.body.summary.visitors).toBe(2);
    expect(results.body.summary.uniqueVisitors).toBe(1);
    expect(results.body.summary.proofsStarted).toBe(1);
    expect(results.body.summary.passed).toBe(1);
    expect(results.body.summary.failed).toBe(0);
    expect(results.body.summary.sybilBlocked).toBe(1);
    expect(results.body.summary.hasSybilRule).toBe(true);
    expect(results.body.participants).toHaveLength(1);
    expect(results.body.participants[0].wallet).toBe(ALICE.toLowerCase());
    expect(results.body.participants[0].status).toBe("qualified");
    expect(results.body.participants[0].accountHash).toMatch(/^0x[0-9a-f]+$/);
    expect(results.body.sybil).toHaveLength(1);
    expect(results.body.sybil[0].attemptedWallet).toBe(BOB.toLowerCase());
    expect(results.body.sybil[0].existingWallet).toBe(ALICE.toLowerCase());
    expect(results.body.sybil[0].blockedAt).toBe("server");
    expect(results.body.sybil[0].accountHash).toBe(results.body.participants[0].accountHash);
    const blob = JSON.stringify(results.body);
    expect(blob).not.toContain("100000001");

    const detail = await request(app).get(`/api/campaigns/${id}/results/wallets/${ALICE}`).set(auth);
    expect(detail.status).toBe(200);
    expect(detail.body.proofs[0].checks.some((c: { name: string; ok: boolean }) => c.ok && c.name.includes("Proof signature"))).toBe(true);
    expect(JSON.stringify(detail.body)).not.toContain("100000001");
    expect(JSON.stringify(detail.body.proofs[0].publicFields)).toContain("[redacted]");

    const csv = await request(app).get(`/api/campaigns/${id}/results.csv`).set(auth);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(ALICE.toLowerCase());
    expect(csv.text).toContain("account_hash");
    expect(csv.text).not.toContain("100000001");

    const merkle = await request(app).get(`/api/campaigns/${id}/results/merkle.json`).set(auth);
    expect(merkle.status).toBe(200);
    expect(merkle.body.merkle.leafEncoding).toEqual(["address"]);
    expect(merkle.body.count).toBe(1);
    expect(merkle.body.merkle.root).toMatch(/^0x/);

    const report = await request(app).post(`/api/campaigns/${id}/rules/0/sybil-report`).send({
      address: BOB,
      txHash: "0x" + "ab".repeat(32),
    });
    expect(report.status).toBe(201);
    const after = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(after.body.summary.sybilBlocked).toBe(2);
    expect(after.body.sybil.some((s: { blockedAt: string }) => s.blockedAt === "contract")).toBe(true);
  });

  it("breaks failed proofs down by reason and hides volume values", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;

    const wrongWallet = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: ALICE, attestation: { ...SAMPLE, recipient: BOB } });
    expect(wrongWallet.status).toBe(422);

    const results = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(results.status).toBe(200);
    expect(results.body.summary.failed).toBe(1);
    expect(results.body.summary.failedByReason.wrong_wallet).toBe(1);
    expect(results.body.participants[0].status).toBe("failed");
    expect(JSON.stringify(results.body)).not.toMatch(/uid-1/);
  });

  it("shows a public X handle only when the campaign opts in", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "X list",
        rules: [{ kind: "x_account", label: "Has an X account", templateId: X_ACCOUNT_CALIBRATION.templateId }],
      })
    ).body.id as string;

    await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: xAccountAtt(ALICE, "alice_dev") });

    const hidden = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(hidden.body.participants[0].publicHandle).toBeNull();
    expect(JSON.stringify(hidden.body)).not.toContain("alice_dev");

    expect((await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ showPublicHandle: true })).status).toBe(200);

    const shown = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(shown.body.campaign.showPublicHandle).toBe(true);
    expect(shown.body.participants[0].publicHandle).toBe("alice_dev");

    const detail = await request(app).get(`/api/campaigns/${id}/results/wallets/${ALICE}`).set(auth);
    expect(JSON.stringify(detail.body.proofs[0].publicFields)).toContain("alice_dev");
  });
});
