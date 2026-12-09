import { describe, expect, it } from "vitest";
import request from "supertest";
import { checkFollowRuleSet, followAdditionParams, userByScreenNameUrl, X_FOLLOW_ATT_CONDITIONS_JSON, X_FOLLOW_TEMPLATE_ID, MAX_X_FOLLOW_RULES } from "../src/x-follow.js";
import { X_ACCOUNT_CALIBRATION } from "../src/known-calibrations.js";
import { fingerprintOf } from "../src/fingerprint.js";
import { getCampaign, updateRuleCalibration } from "../src/db.js";
import type { PrimusAttestation } from "../src/types.js";
import { xAccountAtt } from "./fixtures/attestations.js";
import { ADMIN, ALICE, BOB, NOW_MS, campaignBody, makeApp } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

const RESOLVES = [
  { keyName: "following", parseType: "", parsePath: "$.data.user.result.relationship_perspectives.following" },
  { keyName: "rest_id", parseType: "", parsePath: "$.data.user.result.rest_id" },
  { keyName: "screen_name", parseType: "", parsePath: "$.data.user.result.core.screen_name" },
];

function followAtt(recipient: string, handle: string, over: { following?: boolean; urlHandle?: string } = {}): PrimusAttestation {
  return {
    recipient,
    request: { url: userByScreenNameUrl(over.urlHandle ?? handle), header: "", method: "GET", body: "" },
    reponseResolve: RESOLVES,
    data: JSON.stringify({ following: over.following === false ? "false" : "true", rest_id: "0", screen_name: handle }),
    attConditions: X_FOLLOW_ATT_CONDITIONS_JSON,
    timestamp: NOW_MS - 60_000,
    additionParams: followAdditionParams(handle),
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
  };
}

const followRule = (handle: string) => ({ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: handle });
const create = (app: ReturnType<typeof makeApp>["app"], rules: unknown[], extra: Record<string, unknown> = {}) =>
  request(app).post("/api/campaigns").set(auth).send({ name: "Follow many", maxAgeSeconds: 3600, rules, ...extra });

describe("follow requirement limits", () => {
  it("uses 5 as the cap", () => {
    expect(MAX_X_FOLLOW_RULES).toBe(5);
  });

  it("checkFollowRuleSet ignores other kinds and compares handles loosely", () => {
    expect(checkFollowRuleSet([{ kind: "binance_account" }, { kind: "binance_account" }])).toBeNull();
    expect(checkFollowRuleSet([{ kind: "x_follow", targetHandle: "@Alpha" }, { kind: "x_follow", targetHandle: "beta" }])).toBeNull();
    expect(checkFollowRuleSet([{ kind: "x_follow", targetHandle: "@Alpha" }, { kind: "x_follow", targetHandle: "alpha" }])?.error).toBe("duplicate follow account");
    expect(checkFollowRuleSet([{ kind: "x_follow", targetHandle: "https://x.com/Alpha" }, { kind: "x_follow", targetHandle: "@aLPHA" }])?.error).toBe("duplicate follow account");
  });

  it("creates a campaign with several different follow requirements, each with its own handle", async () => {
    const { app, db } = makeApp();
    const res = await create(app, [followRule("alpha"), followRule("@Beta"), followRule("gamma_3")]);
    expect(res.status).toBe(201);
    const c = (await getCampaign(db, res.body.id))!;
    expect(c.rules.map((r) => r.kind)).toEqual(["x_account", "x_follow", "x_follow", "x_follow"]);
    expect(c.rules.map((r) => r.idx)).toEqual([0, 1, 2, 3]);
    expect(c.rules.slice(1).map((r) => r.label)).toEqual(["Follow @alpha on X", "Follow @Beta on X", "Follow @gamma_3 on X"]);
    expect(c.rules.slice(1).map((r) => JSON.parse(r.additionParams!).targetHandle)).toEqual(["alpha", "Beta", "gamma_3"]);
    expect(c.rules.filter((r) => r.kind === "x_account")).toHaveLength(1);
  });

  it("accepts exactly 5 follow requirements and rejects a 6th", async () => {
    const { app } = makeApp();
    const five = ["a1", "a2", "a3", "a4", "a5"].map(followRule);
    expect((await create(app, five)).status).toBe(201);
    const six = await create(app, [...five, followRule("a6")]);
    expect(six.status).toBe(400);
    expect(six.body.error).toBe("too many follow requirements");
    expect(six.body.message).toMatch(/up to 5/i);
  });

  it("rejects duplicate handles ignoring case, @ and profile links", async () => {
    const { app } = makeApp();
    for (const dup of ["ALPHA", "@alpha", "@@Alpha", "https://x.com/Alpha"]) {
      const res = await create(app, [followRule("alpha"), followRule(dup)]);
      expect(res.status, dup).toBe(400);
      expect(res.body.error, dup).toBe("duplicate follow account");
      expect(res.body.message).toMatch(/is listed more than once/);
    }
  });

  it("rejects a campaign that would exceed the 16 requirement cap once the X account check is added", async () => {
    const { app } = makeApp();
    const others = Array.from({ length: 11 }, (_, i) => ({ kind: "custom", label: `Check ${i}`, templateId: `custom-template-${i}` }));
    const res = await create(app, [...["f1", "f2", "f3", "f4", "f5"].map(followRule), ...others]);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("too many requirements");
    const ok = await create(app, [...["f1", "f2", "f3", "f4", "f5"].map(followRule), ...others.slice(0, 10)]);
    expect(ok.status).toBe(201);
    expect(ok.body.rules).toHaveLength(16);
  });

  it("leaves campaigns without follow requirements and single-follow campaigns working", async () => {
    const { app } = makeApp();
    expect((await create(app, campaignBody().rules)).status).toBe(201);
    const one = await create(app, [followRule("solo")]);
    expect(one.status).toBe(201);
    expect(one.body.rules).toHaveLength(2);
  });
});

describe("several follow requirements: proofs, publishing and results", () => {
  async function setup(handles: string[]) {
    const ctx = makeApp();
    const created = await create(ctx.app, handles.map(followRule));
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const rules = created.body.rules as { idx: number; kind: string; label: string }[];
    const idxOf = (h: string) => rules.find((r) => r.label === `Follow @${h} on X`)!.idx;
    return { ...ctx, id, rules, idxOf };
  }

  const submit = (app: ReturnType<typeof makeApp>["app"], id: string, idx: number, att: PrimusAttestation, wallet = ALICE) =>
    request(app).post(`/api/campaigns/${id}/rules/${idx}/submit`).send({ address: wallet, attestation: att });

  it("accepts each proof only for its own account", async () => {
    const { app, id, idxOf } = await setup(["alpha", "beta"]);
    const wrong = await submit(app, id, idxOf("beta"), followAtt(ALICE, "alpha"));
    expect(wrong.status).toBe(422);
    expect(wrong.body.checks.some((c: { name: string; ok: boolean }) => c.name === "Proof is for the required account" && !c.ok)).toBe(true);
    const mismatchedUrl = await submit(app, id, idxOf("beta"), followAtt(ALICE, "beta", { urlHandle: "alpha" }));
    expect(mismatchedUrl.status).toBe(422);
    expect((await submit(app, id, idxOf("alpha"), followAtt(ALICE, "alpha"))).status).toBe(200);
    expect((await submit(app, id, idxOf("beta"), followAtt(ALICE, "beta"))).status).toBe(200);
  });

  it("pins a different fingerprint per follow rule and publishes all of them", async () => {
    const { app, id, idxOf } = await setup(["alpha", "beta", "gamma"]);
    const early = await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth);
    expect(early.status).toBe(409);
    for (const h of ["alpha", "beta", "gamma"]) expect((await submit(app, id, idxOf(h), followAtt(ALICE, h))).body.calibrated).toBe(true);
    const args = await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth);
    expect(args.status).toBe(200);
    const onchain = args.body.args.rules as { fingerprint: string; conditionsHash: string; sourceKey: string }[];
    expect(onchain).toHaveLength(4);
    const followFps = onchain.slice(1).map((r) => r.fingerprint);
    expect(new Set(followFps).size).toBe(3);
    expect(followFps).toEqual(["alpha", "beta", "gamma"].map((h) => fingerprintOf(followAtt(ALICE, h))));
    expect(onchain[0]!.sourceKey).toBe("screen_name");
    expect(onchain.slice(1).every((r) => r.sourceKey === "")).toBe(true);
  });

  it("refuses to publish when two follow requirements share a fingerprint", async () => {
    const { app, db, id, idxOf } = await setup(["alpha", "beta"]);
    await submit(app, id, idxOf("alpha"), followAtt(ALICE, "alpha"));
    const same = fingerprintOf(followAtt(ALICE, "alpha"));
    await updateRuleCalibration(db, id, idxOf("beta"), { fingerprint: same, conditionsHash: null, passKey: null, passValue: null, sourceKey: null });
    const args = await request(app).get(`/api/campaigns/${id}/onchain-args`).set(auth);
    expect(args.status).toBe(409);
    expect(args.body.error).toBe("follow requirements not distinct");
  });

  it("counts every follow task in results, CSV and per-wallet detail, and never shows the followed account as the participant's handle", async () => {
    const { app, id, idxOf, rules } = await setup(["alpha", "beta"]);
    await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ showPublicHandle: true });
    const anchorIdx = rules.find((r) => r.kind === "x_account")!.idx;

    // BOB proves only one of two follows so far.
    await submit(app, id, anchorIdx, xAccountAtt(BOB, "bob_dev"), BOB);
    await submit(app, id, idxOf("alpha"), followAtt(BOB, "alpha"), BOB);
    let results = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    let bob = results.body.participants.find((p: { wallet: string }) => p.wallet === BOB.toLowerCase());
    expect(bob.rulesProven).toBe(2);
    expect(bob.totalRules).toBe(3);
    expect(bob.status).toBe("in_progress");

    // ALICE proves the follows first, the X account last.
    await submit(app, id, idxOf("alpha"), followAtt(ALICE, "alpha"));
    await submit(app, id, idxOf("beta"), followAtt(ALICE, "beta"));
    await submit(app, id, anchorIdx, xAccountAtt(ALICE, "alice_dev"));
    results = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    const alice = results.body.participants.find((p: { wallet: string }) => p.wallet === ALICE.toLowerCase());
    expect(alice.rulesProven).toBe(3);
    expect(alice.status).toBe("qualified");
    expect(alice.publicHandle).toBe("alice_dev");
    expect(alice.rules.map((r: { status: string }) => r.status)).toEqual(["verified", "verified", "verified"]);
    expect(results.body.campaign.rules).toHaveLength(3);
    expect(results.body.summary.passed).toBe(1);

    const csv = await request(app).get(`/api/campaigns/${id}/results.csv`).set(auth);
    expect(csv.text).toContain(`${ALICE.toLowerCase()},qualified,3/3`);
    expect(csv.text).toContain(`${BOB.toLowerCase()},in_progress,2/3`);

    const detail = await request(app).get(`/api/campaigns/${id}/results/wallets/${ALICE}`).set(auth);
    expect(detail.body.proofs.map((p: { label: string }) => p.label)).toEqual(["Has an X account", "Follow @alpha on X", "Follow @beta on X"]);
    expect(detail.body.publicHandle).toBe("alice_dev");
  });

  it("keeps the participant's handle off the results when the X account proof is missing", async () => {
    const { app, id, idxOf } = await setup(["alpha"]);
    await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ showPublicHandle: true });
    await submit(app, id, idxOf("alpha"), followAtt(ALICE, "alpha"));
    const results = await request(app).get(`/api/campaigns/${id}/results`).set(auth);
    expect(results.body.participants[0].publicHandle).toBeNull();
    void X_ACCOUNT_CALIBRATION;
  });
});
