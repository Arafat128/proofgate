import { describe, expect, it } from "vitest";
import request from "supertest";
import { fingerprintOf } from "../src/fingerprint.js";
import { checkAttestation } from "../src/verify.js";
import {
  PENDING_X_FOLLOW_TEMPLATE_ID,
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
import { lookupXProfile } from "../src/x-follow-lookup.js";
import type { PrimusAttestation } from "../src/types.js";
import { ADMIN, ALICE, NOW_MS, makeApp } from "./helpers.js";
import { createMockPrimus } from "../src/primus.js";
import { getCampaign } from "../src/db.js";

const SETTINGS_RESOLVE = { keyName: "screen_name", parseType: "", parsePath: "$.screen_name" };
const FOLLOW_RESOLVES = [
  { keyName: "", parseType: "", parsePath: "$.data.user.result.relationship_perspectives.following" },
  { keyName: "", parseType: "", parsePath: "$.data.user.result.core.screen_name" },
  SETTINGS_RESOLVE,
];

function xFollowAtt(
  recipient: string,
  opts: { target?: string; follower?: string; following?: boolean; urlTarget?: string; conditionsTarget?: string; ageSeconds?: number } = {},
): PrimusAttestation {
  const target = opts.target ?? "primus_labs";
  const urlTarget = opts.urlTarget ?? target;
  const condTarget = opts.conditionsTarget ?? target;
  const following = opts.following ?? true;
  const follower = opts.follower ?? "example_user";
  const conditions = [
    { op: "STREQ", field: "$.data.user.result.relationship_perspectives.following", value: following ? "true" : "false" },
    { op: "STREQ", field: "$.data.user.result.core.screen_name", value: condTarget },
    { op: "REVEAL_STRING", field: "$.screen_name", reveal_id: "screen_name" },
  ];
  return {
    recipient,
    request: { url: userByScreenNameUrl(urlTarget), header: "", method: "GET", body: "" },
    reponseResolve: FOLLOW_RESOLVES,
    data: JSON.stringify({ screen_name: follower }),
    attConditions: JSON.stringify(conditions),
    timestamp: NOW_MS - (opts.ageSeconds ?? 60) * 1000,
    additionParams: followAdditionParams(target),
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

  it("picks a real template id over the pending sentinel", () => {
    expect(pickXFollowTemplateId({})).toBe(PENDING_X_FOLLOW_TEMPLATE_ID);
    expect(
      pickXFollowTemplateId({ envId: "2e3160ae-8b1e-45e3-8c59-426366278b9d" }),
    ).toBe("2e3160ae-8b1e-45e3-8c59-426366278b9d");
    expect(
      pickXFollowTemplateId({ custom: [{ kind: "x_follow", templateId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }] }),
    ).toBe("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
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
    expect(checks.find((c) => c.name === "request URL target handle")?.ok).toBe(false);
    expect(checks.find((c) => c.name === "attested target handle")?.ok).toBe(false);
  });

  it("rejects following=false", () => {
    const checks = checkXFollowBinding(xFollowAtt(ALICE, { target: "primus_labs", following: false }), "primus_labs");
    expect(checks.find((c) => c.name === "following is true")?.ok).toBe(false);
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
        rules: [{ kind: "x_follow", label: "Follow", templateId: PENDING_X_FOLLOW_TEMPLATE_ID, targetHandle: "@Primus_Labs" }],
      });
    expect(res.status).toBe(201);
    const c = getCampaign(db, res.body.id)!;
    const rule = c.rules[0]!;
    expect(rule.label).toBe(followRuleLabel("Primus_Labs"));
    expect(rule.sourceKey).toBe("screen_name");
    expect(rule.attConditions).toEqual(followAttConditions("Primus_Labs"));
    expect(rule.additionParams).toBe(followAdditionParams("Primus_Labs"));
    expect(targetHandleOf(rule)).toBe("Primus_Labs");
    expect(rule.templateId).toBe(PENDING_X_FOLLOW_TEMPLATE_ID);
  });

  it("rejects an invalid handle at create", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/api/campaigns")
      .set("authorization", `Bearer ${ADMIN}`)
      .send({
        name: "Follow us",
        maxAgeSeconds: 3600,
        rules: [{ kind: "x_follow", label: "Follow", templateId: PENDING_X_FOLLOW_TEMPLATE_ID, targetHandle: "not a handle" }],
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
        rules: [{ kind: "x_follow", label: "Follow", templateId: PENDING_X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const campaign = getCampaign(db, created.body.id)!;
    const rule = campaign.rules[0]!;
    const primus = createMockPrimus();

    const ok = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: xFollowAtt(ALICE, { target: "primus_labs" }),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(ok.ok, JSON.stringify(ok.checks)).toBe(true);
    expect(ok.sourceValue).toBe("example_user");
    expect(ok.sourceId).toMatch(/^0x[0-9a-f]{64}$/);

    const wrong = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: xFollowAtt(ALICE, { target: "someone_else", urlTarget: "someone_else", conditionsTarget: "someone_else" }),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(wrong.ok).toBe(false);
    expect(wrong.checks.some((c) => c.name.includes("handle") && !c.ok)).toBe(true);

    const unfollowed = checkAttestation({
      primus, campaign, rule, wallet: ALICE,
      att: xFollowAtt(ALICE, { target: "primus_labs", following: false }),
      nowSeconds: Math.floor(NOW_MS / 1000),
    });
    expect(unfollowed.ok).toBe(false);
    expect(unfollowed.checks.find((c) => c.name === "following is true")?.ok).toBe(false);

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
        rules: [{ kind: "x_follow", label: "Follow", templateId: PENDING_X_FOLLOW_TEMPLATE_ID, targetHandle: "primus_labs" }],
      });
    const id = created.body.id as string;
    const bad = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({
        address: ALICE,
        attestation: xFollowAtt(ALICE, { target: "other_acct", urlTarget: "other_acct", conditionsTarget: "other_acct" }),
      });
    expect(bad.status).toBe(422);
    expect(bad.body.ok).toBe(false);

    const noFollow = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({
        address: ALICE,
        attestation: xFollowAtt(ALICE, { target: "primus_labs", following: false }),
      });
    expect(noFollow.status).toBe(422);

    const good = await request(app)
      .post(`/api/campaigns/${id}/rules/0/submit`)
      .send({
        address: ALICE,
        attestation: xFollowAtt(ALICE, { target: "primus_labs" }),
      });
    expect(good.status).toBe(200);
    expect(good.body.ok).toBe(true);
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
