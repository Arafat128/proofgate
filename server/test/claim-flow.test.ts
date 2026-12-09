import request from "supertest";
import { describe, expect, it } from "vitest";
import { BINANCE_ACCOUNT_CALIBRATION, BINANCE_VOLUME_GT100_CALIBRATION, X_ACCOUNT_CALIBRATION } from "../src/known-calibrations.js";
import { applyKnownCalibrations } from "../src/apply-calibration.js";
import { binanceAccountAtt, binanceVolumeAtt, BINANCE_ACCOUNT_CH, BINANCE_ACCOUNT_FP, BINANCE_VOLUME_CH, BINANCE_VOLUME_FP, xAccountAtt, X_ACCOUNT_CH, X_ACCOUNT_FP } from "./fixtures/attestations.js";
import { ADMIN, ALICE, BOB, makeApp } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("known template calibrations (redacted fixtures)", () => {
  it("pins the real Binance account and X ownership fingerprints and condition hashes", () => {
    expect(BINANCE_ACCOUNT_FP).toBe(BINANCE_ACCOUNT_CALIBRATION.fingerprint);
    expect(BINANCE_ACCOUNT_CH).toBe(BINANCE_ACCOUNT_CALIBRATION.conditionsHash);
    expect(X_ACCOUNT_FP).toBe(X_ACCOUNT_CALIBRATION.fingerprint);
    expect(X_ACCOUNT_CH).toBe(X_ACCOUNT_CALIBRATION.conditionsHash);
    expect(BINANCE_VOLUME_FP).toBe(BINANCE_VOLUME_GT100_CALIBRATION.fingerprint);
    expect(BINANCE_VOLUME_CH).toBe(BINANCE_VOLUME_GT100_CALIBRATION.conditionsHash);
  });

  it("auto-calibrates a new list from the template registry (no personal values pinned)", async () => {
    const { app } = makeApp();
    const created = await request(app).post("/api/campaigns").set(auth).send({
      name: "Binance list",
      rules: [{ kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId }],
    });
    expect(created.status).toBe(201);
    const rule = created.body.rules[0];
    expect(rule.fingerprint).toBe(BINANCE_ACCOUNT_FP);
    expect(rule.conditionsHash).toBe(BINANCE_ACCOUNT_CH);
    expect(rule.sourceKey).toBe("userId");
    expect(rule.passKey).toBe("userId");
    expect(rule.passValue).toBeNull();
  });
});

describe("end-to-end: create a list, claim, then block the same source account on a second wallet", () => {
  it("Binance account ownership", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "Binance list",
        rules: [{ kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId }],
      })
    ).body.id;

    const first = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: ALICE, attestation: binanceAccountAtt(ALICE, "100000001") });
    expect(first.status).toBe(200);
    expect(first.body.ok).toBe(true);
    expect(first.body.checks.every((c: { ok: boolean }) => c.ok)).toBe(true);
    // checks must not echo the account id
    expect(JSON.stringify(first.body.checks)).not.toContain("100000001");

    const status = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
    expect(status.body.eligibleOffchain).toBe(true);
    expect(status.body.rules[0].status).toBe("verified");
    expect(status.body.rules[0].attestation?.data).toBeDefined();

    const stolen = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: BOB, attestation: binanceAccountAtt(BOB, "100000001") });
    expect(stolen.status).toBe(422);
    expect(stolen.body.ok).toBe(false);
    expect(JSON.stringify(stolen.body.checks)).toContain("another wallet");
    expect(JSON.stringify(stolen.body)).not.toContain("100000001");

    // a different account on Bob's wallet is fine
    const other = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: BOB, attestation: binanceAccountAtt(BOB, "100000002") });
    expect(other.status).toBe(200);

    const parts = await request(app).get(`/api/campaigns/${id}/participants`).set(auth);
    expect(parts.status).toBe(200);
    const rows = parts.body.participants as { wallet: string; status: string }[];
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.wallet === ALICE.toLowerCase())?.status).toBe("qualified");
    expect(rows.find((r) => r.wallet === BOB.toLowerCase())?.status).toBe("qualified");
    expect(JSON.stringify(parts.body)).not.toContain("100000001");
  });

  it("X account ownership uses screen_name as the anti-Sybil key", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "X list",
        rules: [{ kind: "x_account", label: "Has an X account", templateId: X_ACCOUNT_CALIBRATION.templateId }],
      })
    ).body.id;

    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: xAccountAtt(ALICE, "example_user") })).status).toBe(200);
    const stolen = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: xAccountAtt(BOB, "example_user") });
    expect(stolen.status).toBe(422);
    expect(JSON.stringify(stolen.body)).not.toContain("example_user");
  });

  it("applies pinned calibration to an existing uncalibrated list and backfills source ids", async () => {
    const { app, db } = makeApp();
    // insert as if created before calibration was known: bypass auto-fill by using a custom kind? we force-null after create.
    const created = await request(app).post("/api/campaigns").set(auth).send({
      name: "Legacy Binance",
      rules: [{ kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId }],
    });
    const id = created.body.id;
    // strip calibration to simulate a pre-calibration row, then submit (uncalibrated rules still accept a valid proof)
    await db.prepare("UPDATE rules SET fingerprint = NULL, conditions_hash = NULL, source_key = NULL, pass_key = NULL, pass_value = NULL WHERE campaign_id = ?").run(id);
    const submitted = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: ALICE, attestation: binanceAccountAtt(ALICE, "100000001") });
    expect(submitted.status).toBe(200);
    expect((await request(app).get(`/api/campaigns/${id}`)).body.rules[0].sourceKey).toBeNull();

    await applyKnownCalibrations(db);
    const rule = (await request(app).get(`/api/campaigns/${id}`)).body.rules[0];
    expect(rule.fingerprint).toBe(BINANCE_ACCOUNT_FP);
    expect(rule.sourceKey).toBe("userId");
    expect(rule.passValue).toBeNull();

    const stolen = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({ address: BOB, attestation: binanceAccountAtt(BOB, "100000001") });
    expect(stolen.status).toBe(422);
  });

  it("auto-calibrates Binance volume > $100 without pinning a volume or a source id", async () => {
    const { app } = makeApp();
    const created = await request(app).post("/api/campaigns").set(auth).send({
      name: "Volume list",
      rules: [
        { kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId },
        { kind: "binance_volume", label: "Spot volume", templateId: BINANCE_VOLUME_GT100_CALIBRATION.templateId },
      ],
    });
    expect(created.status).toBe(201);
    const vol = created.body.rules[1];
    expect(vol.fingerprint).toBe(BINANCE_VOLUME_FP);
    expect(vol.conditionsHash).toBe(BINANCE_VOLUME_CH);
    expect(vol.sourceKey).toBeNull();
    expect(vol.passKey).toBe("spotVolume30d");
    expect(vol.passValue).toBeNull();

    const first = await request(app).post(`/api/campaigns/${created.body.id}/rules/1/submit`).send({ address: ALICE, attestation: binanceVolumeAtt(ALICE, "1000") });
    expect(first.status).toBe(200);
    expect(JSON.stringify(first.body.checks)).not.toContain("1000");
  });

  it("two-rule list: account + volume, then same Binance account on a second wallet is blocked", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "First Binance proof",
        rules: [
          { kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId },
          { kind: "binance_volume", label: "Spot volume", templateId: BINANCE_VOLUME_GT100_CALIBRATION.templateId },
        ],
      })
    ).body.id;

    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAccountAtt(ALICE, "100000001") })).status).toBe(200);
    expect((await request(app).post(`/api/campaigns/${id}/rules/1/submit`).send({ address: ALICE, attestation: binanceVolumeAtt(ALICE, "1000") })).status).toBe(200);
    expect((await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE })).body.eligibleOffchain).toBe(true);

    const stolen = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAccountAtt(BOB, "100000001") });
    expect(stolen.status).toBe(422);
  });

  it("status includes the on-chain tx hash after a claim is recorded", async () => {
    const { app } = makeApp();
    const id = (
      await request(app).post("/api/campaigns").set(auth).send({
        name: "First Binance proof",
        rules: [
          { kind: "binance_account", label: "Has a Binance account", templateId: BINANCE_ACCOUNT_CALIBRATION.templateId },
        ],
      })
    ).body.id;
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAccountAtt(ALICE, "100000001") })).status).toBe(200);
    const before = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
    expect(before.body.rules[0].txHash).toBe(null);
    const txHash = "0x" + "ab".repeat(32);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/claimed`).send({ address: ALICE, txHash })).status).toBe(200);
    const after = await request(app).get(`/api/campaigns/${id}/status`).query({ address: ALICE });
    expect(after.body.rules[0].status).toBe("verified");
    expect(after.body.rules[0].txHash).toBe(txHash);
  });
});
