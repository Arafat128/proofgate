import { describe, expect, it } from "vitest";
import request from "supertest";
import { fingerprintOf } from "../src/fingerprint.js";
import { calibrateUnpinnedRulesFromSubmissions } from "../src/apply-calibration.js";
import { checkAttestation } from "../src/verify.js";
import { conditionsHashOf } from "../src/fingerprint.js";
import {
  X_FOLLOW_ATT_CONDITIONS_JSON,
  X_FOLLOW_CONDITIONS_HASH,
  X_FOLLOW_TEMPLATE_ID,
  canonicalHandle,
  checkXFollowBinding,
  followAdditionParams,
  followAttConditions,
  followRuleLabel,
  isValidHandle,
  normalizeHandle,
  pickXFollowTemplateId,
  screenNameFromRequestUrl,
  targetHandleOf,
  userByScreenNameUrl,
} from "../src/x-follow.js";
import { X_ACCOUNT_TEMPLATE_ID } from "../src/known-calibrations.js";
import { lookupXProfile } from "../src/x-follow-lookup.js";
import type { PrimusAttestation } from "../src/types.js";
import { ADMIN, ALICE, NOW_MS, makeApp } from "./helpers.js";
import { createMockPrimus } from "../src/primus.js";
import { getCampaign } from "../src/db.js";

const FOLLOW_RESOLVES = [
  { keyName: "following", parseType: "", parsePath: "$.data.user.result.relationship_perspectives.following" },
  { keyName: "screen_name", parseType: "", parsePath: "$.data.user.result.core.screen_name" },
  { keyName: "rest_id", parseType: "", parsePath: "$.data.user.result.rest_id" },
];

function xFollowAtt(
  recipient: string,
  opts: { target?: string; following?: boolean; urlTarget?: string; conditionsTarget?: string; ageSeconds?: number; queryId?: string } = {},
): PrimusAttestation {
  const target = opts.target ?? "primus_labs";
  const urlTarget = opts.urlTarget ?? target;
  const condTarget = opts.conditionsTarget ?? target;
  const following = opts.following ?? true;
  const conditions = [
    { op: "STREQ", field: "$.data.user.result.relationship_perspectives.following", value: following ? "true" : "false" },
    { op: "STREQ", field: "$.data.user.result.core.screen_name", value: condTarget },
  ];
  return {
    recipient,
    request: { url: userByScreenNameUrl(urlTarget, opts.queryId), header: "", method: "GET", body: "" },
    reponseResolve: FOLLOW_RESOLVES,
    data: JSON.stringify({ following: following ? "true" : "false", screen_name: condTarget, rest_id: "0" }),
    attConditions: JSON.stringify(conditions),
    timestamp: NOW_MS - (opts.ageSeconds ?? 60) * 1000,
    additionParams: followAdditionParams(target),
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
  };
}

/** Redacted shape of the 29 Nov 2026 live attestation for Follow @primus_labs.
 *  The extension revealed data items instead of applying our STREQ conditions.
 *  rest_id is a placeholder, not a real account id.
 */
const REAL_FOLLOW_URL =
  "https://x.com/i/api/graphql/AMIBMjtxEEATh4z8V9GtRg/UserByScreenName?variables=%7B%22screen_name%22%3A%22primus_labs%22%2C%22withGrokTranslatedBio%22%3Atrue%7D&features=%7B%22hidden_profile_subscriptions_enabled%22%3Atrue%2C%22profile_label_improvements_pcf_label_in_post_enabled%22%3Atrue%2C%22responsive_web_profile_redirect_enabled%22%3Atrue%2C%22rweb_tipjar_consumption_enabled%22%3Afalse%2C%22verified_phone_label_enabled%22%3Afalse%2C%22subscriptions_verification_info_is_identity_verified_enabled%22%3Atrue%2C%22subscriptions_verification_info_verified_since_enabled%22%3Atrue%2C%22highlights_tweets_tab_ui_enabled%22%3Atrue%2C%22responsive_web_twitter_article_notes_tab_enabled%22%3Atrue%2C%22subscriptions_feature_can_gift_premium%22%3Afalse%2C%22creator_subscriptions_tweet_preview_api_enabled%22%3Atrue%2C%22responsive_web_graphql_timeline_navigation_enabled%22%3Atrue%7D&fieldToggles=%7B%22withPayments%22%3Afalse%2C%22withAuxiliaryUserLabels%22%3Atrue%7D";

const REAL_FOLLOW_RESOLVES = [
  { keyName: "following", parseType: "", parsePath: "$.data.user.result.relationship_perspectives.following" },
  { keyName: "rest_id", parseType: "", parsePath: "$.data.user.result.rest_id" },
  { keyName: "screen_name", parseType: "", parsePath: "$.data.user.result.core.screen_name" },
];

function realShapeFollowAtt(
  recipient: string,
  opts: { following?: boolean; screenName?: string; ageSeconds?: number } = {},
): PrimusAttestation {
  const following = opts.following ?? true;
  const screenName = opts.screenName ?? "primus_labs";
  return {
    recipient,
    request: { url: REAL_FOLLOW_URL, header: "", method: "GET", body: "" },
    reponseResolve: REAL_FOLLOW_RESOLVES,
    data: JSON.stringify({ following: following ? "true" : "false", rest_id: "0", screen_name: screenName }),
    attConditions: X_FOLLOW_ATT_CONDITIONS_JSON,
    timestamp: NOW_MS - (opts.ageSeconds ?? 60) * 1000,
    additionParams: followAdditionParams("primus_labs"),
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
  };
}

describe("x-follow helpers", () => {
  it("normalizes and validates handles", () => {
    expect(normalizeHandle("@Primus_Labs")).toBe("Primus_Labs");
    expect(normalizeHandle("https://x.com/primus_labs/status/1")).toBe("primus_labs");
    expect(isValidHandle("primus_labs")).toBe(true);
    expect(isValidHandle("@ok")).toBe(true);
    expect(isValidHandle("")).toBe(false);
    expect(isValidHandle("this_handle_is_way_too_long")).toBe(false);
    expect(isValidHandle("bad-handle")).toBe(false);
    expect(canonicalHandle("@Foo")).toBe("foo");
  });

  it("reads the target handle from a UserByScreenName URL", () => {
    expect(screenNameFromRequestUrl(userByScreenNameUrl("pharos_network"))).toBe("pharos_network");
  });

  it("produces different fingerprints for different target handles", () => {
    const a = xFollowAtt(ALICE, { target: "aaa" });
    const b = xFollowAtt(ALICE, { target: "bbb" });
    expect(fingerprintOf(a)).not.toBe(fingerprintOf(b));
  });

  it("defaults to the Lab Master X Follow Account template", () => {
    expect(pickXFollowTemplateId({})).toBe(X_FOLLOW_TEMPLATE_ID);
    expect(
      pickXFollowTemplateId({ envId: "2e3160ae-8b1e-45e3-8c59-426366278b9d" }),
    ).toBe("2e3160ae-8b1e-45e3-8c59-426366278b9d");
    expect(
      pickXFollowTemplateId({ custom: [{ kind: "x_follow", templateId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }] }),
    ).toBe("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
  });

  it("accepts any UserByScreenName query-id hash in the path", () => {
    const att = xFollowAtt(ALICE, { target: "primus_labs", queryId: "RotatedQueryIdXXXX" });
    const checks = checkXFollowBinding(att, "primus_labs");
    expect(checks.find((c) => c.name === "This is a follow check")?.ok).toBe(true);
    expect(checks.every((c) => c.ok), JSON.stringify(checks)).toBe(true);
  });
});

describe("x-follow binding", () => {
  it("accepts a proof that follows the campaign handle", () => {
    const checks = checkXFollowBinding(xFollowAtt(ALICE, { target: "primus_labs" }), "Primus_Labs");
    expect(checks.every((c) => c.ok), JSON.stringify(checks)).toBe(true);
  });

  it("rejects a proof for a different handle", () => {
    const att = xFollowAtt(ALICE, { target: "other_user", urlTarget: "other_user", conditionsTarget: "other_user" });
    const checks = checkXFollowBinding(att, "primus_labs");
    expect(checks.find((c) => c.name === "Follows the required account")?.ok).toBe(false);
    expect(checks.find((c) => c.name === "Proof is for the required account")?.ok).toBe(false);
  });

  it("rejects following=false", () => {
    const checks = checkXFollowBinding(xFollowAtt(ALICE, { target: "primus_labs", following: false }), "primus_labs");
    expect(checks.find((c) => c.name === "Account is following the required profile")?.ok).toBe(false);
  });

  it("accepts the live REVEAL_STRING shape when data shows following=true and the target handle", () => {
    const att = realShapeFollowAtt(ALICE);
    const checks = checkXFollowBinding(att, "primus_labs");
    expect(checks.every((c) => c.ok), JSON.stringify(checks)).toBe(true);
    expect(fingerprintOf(att)).toBe("0xdc02504e331b218f2759e40146529a9b9e3aa391ab35f838a3983c9984ee901b");
    expect(conditionsHashOf(att.attConditions)).toBe(X_FOLLOW_CONDITIONS_HASH);
  });

  it("rejects the live shape when following is false or the revealed handle is wrong", () => {
    expect(checkXFollowBinding(realShapeFollowAtt(ALICE, { following: false }), "primus_labs").find((c) => c.name === "Account is following the required profile")?.ok).toBe(false);
    expect(checkXFollowBinding(realShapeFollowAtt(ALICE, { screenName: "someone_else" }), "primus_labs").find((c) => c.name === "Proof is for the required account")?.ok).toBe(false);
  });
});

describe("x-follow campaigns", () => {
  it("hydrates conditions, launch page, and anti-Sybil key from the handle", async () => {
    const { app, db } = makeApp();
    const res = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "@Primus_Labs" }],
      });
    expect(res.status).toBe(201);
    const c = (await getCampaign(db, res.body.id))!;
    expect(c.rules).toHaveLength(2);
    const anchor = c.rules[0]!;
    const rule = c.rules[1]!;
    expect(anchor.kind).toBe("x_account");
    expect(anchor.templateId).toBe(X_ACCOUNT_TEMPLATE_ID);
    expect(anchor.sourceKey).toBe("screen_name");
    expect(rule.kind).toBe("x_follow");
    expect(rule.label).toBe(followRuleLabel("Primus_Labs"));
    expect(rule.sourceKey).toBeNull();
    expect(rule.attConditions).toEqual(followAttConditions("Primus_Labs"));
    expect(rule.additionParams).toBe(followAdditionParams("Primus_Labs"));
    expect(targetHandleOf(rule)).toBe("Primus_Labs");
    expect(rule.templateId).toBe(X_FOLLOW_TEMPLATE_ID);
    expect(rule.conditionsHash).toBe(X_FOLLOW_CONDITIONS_HASH);
    expect(JSON.stringify(rule.attConditions)).not.toMatch(/settings\.json/);
    expect(JSON.stringify(rule.attConditions ?? [])).toContain("REVEAL_STRING");
  });

  it("does not add a second X account rule when one is already present", async () => {
    const { app, db } = makeApp();
    const res = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [
          { kind: "x_account", label: "Has an X account", templateId: X_ACCOUNT_TEMPLATE_ID },
          { kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" },
        ],
      });
    expect(res.status).toBe(201);
    const c = (await getCampaign(db, res.body.id))!;
    expect(c.rules).toHaveLength(2);
    expect(c.rules.filter((r) => r.kind === "x_account")).toHaveLength(1);
    expect(c.rules.filter((r) => r.kind === "x_follow")).toHaveLength(1);
  });

  it("rejects an invalid handle at create", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "not a handle" }],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/handle/i);
  });

  it("accepts a matching follow proof and rejects a wrong handle or following=false", async () => {
    const { app, db, config } = makeApp();
    const created = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const campaign = (await getCampaign(db, created.body.id))!;
    const rule = campaign.rules.find((r) => r.kind === "x_follow")!;
    const primus = createMockPrimus();

    const ok = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: realShapeFollowAtt(ALICE),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(ok.ok, JSON.stringify(ok.checks)).toBe(true);
    expect(ok.sourceValue).toBeNull();
    expect(ok.sourceId).toBeNull();

    const wrong = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: realShapeFollowAtt(ALICE, { screenName: "someone_else" }),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(wrong.ok).toBe(false);
    expect(wrong.checks.some((c) => c.name.includes("required account") && !c.ok)).toBe(true);

    const unfollowed = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: realShapeFollowAtt(ALICE, { following: false }),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(unfollowed.ok).toBe(false);
    expect(unfollowed.checks.find((c) => c.name === "Account is following the required profile")?.ok).toBe(false);

    void config;
  });

  it("rejects a wrong-handle submission on the claim path", async () => {
    const { app } = makeApp();
    const created = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const id = created.body.id as string;
    const followIdx = (created.body.rules as { kind: string; idx: number }[]).find((r) => r.kind === "x_follow")!.idx;
    const bad = await request(app)
      .post(`/api/campaigns/${id}/rules/${followIdx}/submit`)
      .send({
        address: ALICE,
        attestation: realShapeFollowAtt(ALICE, { screenName: "other_acct" }),
      });
    expect(bad.status).toBe(422);
    expect(bad.body.ok).toBe(false);

    const noFollow = await request(app)
      .post(`/api/campaigns/${id}/rules/${followIdx}/submit`)
      .send({
        address: ALICE,
        attestation: realShapeFollowAtt(ALICE, { following: false }),
      });
    expect(noFollow.status).toBe(422);

    const good = await request(app)
      .post(`/api/campaigns/${id}/rules/${followIdx}/submit`)
      .send({
        address: ALICE,
        attestation: realShapeFollowAtt(ALICE),
      });
    expect(good.status).toBe(200);
    expect(good.body.ok).toBe(true);
    expect(good.body.calibrated).toBe(true);
    const after = await request(app).get(`/api/campaigns/${id}`);
    const follow = (after.body.rules as { kind: string; fingerprint: string | null }[]).find((r) => r.kind === "x_follow")!;
    expect(follow.fingerprint).toBe(fingerprintOf(realShapeFollowAtt(ALICE)));
    // X account ownership was auto-added and is already pinned, so the campaign can be published.
    const args = await request(app).get(`/api/campaigns/${id}/onchain-args`).set("authorization", `Bearer ${ADMIN}`);
    expect(args.status).toBe(200);

    // A rejected proof must not pin a fingerprint.
    const { app: app2 } = makeApp();
    const created2 = await request(app2)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const id2 = created2.body.id as string;
    const followIdx2 = (created2.body.rules as { kind: string; idx: number }[]).find((r) => r.kind === "x_follow")!.idx;
    await request(app2)
      .post(`/api/campaigns/${id2}/rules/${followIdx2}/submit`)
      .send({ address: ALICE, attestation: realShapeFollowAtt(ALICE, { following: false }) });
    const rejected = await request(app2).get(`/api/campaigns/${id2}`);
    const follow2 = (rejected.body.rules as { kind: string; fingerprint: string | null }[]).find((r) => r.kind === "x_follow")!;
    expect(follow2.fingerprint).toBeNull();
  });

  it("pins a follow fingerprint from an existing verified submission on startup", async () => {
    const { app, db } = makeApp();
    const created = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const id = created.body.id as string;
    const followIdx = (created.body.rules as { kind: string; idx: number }[]).find((r) => r.kind === "x_follow")!.idx;
    const att = realShapeFollowAtt(ALICE);
    // Store a verified proof without going through the submit auto-pin path.
    await db.prepare(
      "INSERT INTO submissions (campaign_id, rule_idx, wallet, source_id, status, reason, attestation, checks_json, tx_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, followIdx, ALICE.toLowerCase(), null, "verified", null, JSON.stringify(att), "[]", "", Date.now());
    await db.prepare("UPDATE rules SET fingerprint = NULL WHERE campaign_id = ? AND idx = ?").run(id, followIdx);
    const before = (await request(app).get(`/api/campaigns/${id}`)).body.rules.find((r: { kind: string }) => r.kind === "x_follow");
    expect(before.fingerprint).toBeNull();
    await calibrateUnpinnedRulesFromSubmissions(db);
    const after = (await request(app).get(`/api/campaigns/${id}`)).body.rules.find((r: { kind: string }) => r.kind === "x_follow");
    expect(after.fingerprint).toBe(fingerprintOf(att));
  });
});

describe("x-follow lookup", () => {
  it("fills a public profile card from a lookup response", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ user: { name: "Primus", screen_name: "primus_labs", avatar_url: "https://img.example/a.png", id_str: "123" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const card = await lookupXProfile("primus_labs", fetchImpl);
    expect(card).toEqual({ handle: "primus_labs", name: "Primus", avatarUrl: "https://img.example/a.png", restId: "123" });
  });

  it("returns an empty card when lookup fails", async () => {
    const fetchImpl = (async () => { throw new Error("offline"); }) as typeof fetch;
    const card = await lookupXProfile("primus_labs", fetchImpl);
    expect(card).toEqual({ handle: "primus_labs", name: null, avatarUrl: null, restId: null });
  });

  it("serves GET /api/x/lookup", async () => {
    const { app } = makeApp();
    const bad = await request(app).get("/api/x/lookup?handle=nope!");
    expect(bad.status).toBe(400);
    const ok = await request(app).get("/api/x/lookup?handle=primus_labs");
    expect(ok.status).toBe(200);
    expect(ok.body.handle).toBe("primus_labs");
  });
});
