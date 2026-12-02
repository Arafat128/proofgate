import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { createMockPrimus } from "../src/primus.js";
import { ADMIN, ALICE, BOB, makeApp, NOW_MS } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

function validBody(over: Record<string, unknown> = {}) {
  return {
    title: "GitHub account older than one year",
    description: "We want to check that a contributor has had a GitHub account for at least a year.",
    sourceUrl: "https://github.com",
    exampleCondition: "GitHub account older than 1 year",
    projectName: "Acme builders",
    contactX: "@acme",
    contactTelegram: "",
    contactEmail: "team@example.com",
    wallet: "",
    ...over,
  };
}

describe("template requests", () => {
  it("creates a request, hides contact on the public board, and shows status", async () => {
    const { app } = makeApp();
    const created = await request(app).post("/api/template-requests").send(validBody());
    expect(created.status).toBe(201);
    expect(created.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.body.status).toBe("new");
    const id = created.body.id as string;

    const board = await request(app).get("/api/template-requests");
    expect(board.status).toBe(200);
    expect(board.body.requests).toHaveLength(1);
    expect(board.body.requests[0].title).toBe("GitHub account older than one year");
    expect(board.body.requests[0].upvotes).toBe(0);
    expect(board.body.requests[0].contactEmail).toBeUndefined();
    expect(board.body.requests[0].contactX).toBeUndefined();
    expect(JSON.stringify(board.body)).not.toContain("team@example.com");

    const status = await request(app).get(`/api/template-requests/${id}`);
    expect(status.status).toBe(200);
    expect(status.body.status).toBe("new");
    expect(status.body.description).toMatch(/GitHub account/);
    expect(status.body.contactEmail).toBeUndefined();
    expect(JSON.stringify(status.body)).not.toContain("team@example.com");
  });

  it("rejects missing fields, a bad URL, and a form with no contact", async () => {
    const { app } = makeApp();
    expect((await request(app).post("/api/template-requests").send(validBody({ title: "ab" }))).status).toBe(400);
    expect((await request(app).post("/api/template-requests").send(validBody({ sourceUrl: "javascript:alert(1)" }))).status).toBe(400);
    expect((await request(app).post("/api/template-requests").send(validBody({ contactX: "", contactTelegram: "", contactEmail: "" }))).status).toBe(400);
    expect((await request(app).post("/api/template-requests").send(validBody({ wallet: "not-an-address" }))).status).toBe(400);
  });

  it("ignores honeypot spam without listing it", async () => {
    const { app } = makeApp();
    const spam = await request(app).post("/api/template-requests").send(validBody({ company: "https://spam.test" }));
    expect(spam.status).toBe(201);
    const board = await request(app).get("/api/template-requests");
    expect(board.body.requests).toEqual([]);
    expect((await request(app).get(`/api/template-requests/${spam.body.id}`)).status).toBe(404);
  });

  it("lets the owner change status, add a note, and link a template when done", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/template-requests").send(validBody())).body.id as string;

    const denied = await request(app).patch(`/api/admin/template-requests/${id}`).send({ status: "in_progress" });
    expect(denied.status).toBe(401);

    const started = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth)
      .send({ status: "in_progress", ownerNote: "Looking at this in DevHub." });
    expect(started.status).toBe(200);
    expect(started.body.request.status).toBe("in_progress");
    expect(started.body.request.contactEmail).toBe("team@example.com");

    const publicView = await request(app).get(`/api/template-requests/${id}`);
    expect(publicView.body.status).toBe("in_progress");
    expect(publicView.body.ownerNote).toBe("Looking at this in DevHub.");

    const missingId = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth).send({ status: "done" });
    expect(missingId.status).toBe(400);

    const tid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const done = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth).send({
      status: "done",
      templateId: tid,
      templateTitle: "GitHub account age",
      templateKind: "custom",
      ownerNote: "Template is ready to use.",
    });
    expect(done.status).toBe(200);
    expect(done.body.request.status).toBe("done");
    expect(done.body.request.templateId).toBe(tid);

    const catalog = await request(app).get("/api/templates");
    expect(catalog.status).toBe(200);
    expect(catalog.body.some((t: { templateId?: string; title: string }) => t.templateId === tid && t.title === "GitHub account age")).toBe(true);

    const adminList = await request(app).get("/api/admin/template-requests?status=done").set(auth);
    expect(adminList.status).toBe(200);
    expect(adminList.body.newCount).toBe(0);
    expect(adminList.body.requests).toHaveLength(1);
  });

  it("counts one upvote per wallet or IP and rejects a second vote", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/template-requests").send(validBody())).body.id as string;

    const first = await request(app).post(`/api/template-requests/${id}/upvote`).send({});
    expect(first.status).toBe(200);
    expect(first.body.upvotes).toBe(1);
    expect((await request(app).post(`/api/template-requests/${id}/upvote`).send({})).status).toBe(409);

    const alice = await request(app).post(`/api/template-requests/${id}/upvote`).send({ wallet: ALICE });
    expect(alice.status).toBe(200);
    expect(alice.body.upvotes).toBe(2);
    expect((await request(app).post(`/api/template-requests/${id}/upvote`).send({ wallet: ALICE })).status).toBe(409);

    const bob = await request(app).post(`/api/template-requests/${id}/upvote`).send({ wallet: BOB });
    expect(bob.status).toBe(200);
    expect(bob.body.upvotes).toBe(3);
    expect((await request(app).get("/api/template-requests")).body.requests[0].upvotes).toBe(3);
  });

  it("counts one upvote per browser visitor and rate-limits bursts from one IP", async () => {
    const config = loadConfig({
      PROOFGATE_MODE: "mock",
      ADMIN_TOKEN: ADMIN,
      ADMIN_AUTH: "token",
      HOST: "127.0.0.1",
    } as NodeJS.ProcessEnv);
    const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    const uniqueApp = createApp({
      db: openDb(":memory:"),
      primus: createMockPrimus(),
      config,
      now: () => NOW_MS,
      requestLimit: { max: 100, minIntervalMs: 0 },
    });
    const uniqueId = (await request(uniqueApp).post("/api/template-requests").send(validBody())).body.id as string;
    expect((await request(uniqueApp).post(`/api/template-requests/${uniqueId}/upvote`).send({ visitor: a })).status).toBe(200);
    expect((await request(uniqueApp).post(`/api/template-requests/${uniqueId}/upvote`).send({ visitor: a })).status).toBe(409);
    const secondUnique = await request(uniqueApp).post(`/api/template-requests/${uniqueId}/upvote`).send({ visitor: b });
    expect(secondUnique.status).toBe(200);
    expect(secondUnique.body.upvotes).toBe(2);

    const app = createApp({
      db: openDb(":memory:"),
      primus: createMockPrimus(),
      config,
      now: () => NOW_MS,
      requestLimit: { max: 100, minIntervalMs: 0 },
      upvoteLimit: { max: 2, windowMs: 60_000, minIntervalMs: 0 },
    });
    const id = (await request(app).post("/api/template-requests").send(validBody())).body.id as string;
    expect((await request(app).post(`/api/template-requests/${id}/upvote`).send({ visitor: a })).status).toBe(200);
    expect((await request(app).post(`/api/template-requests/${id}/upvote`).send({ visitor: b })).status).toBe(200);
    const third = await request(app).post(`/api/template-requests/${id}/upvote`).send({ visitor: c });
    expect(third.status).toBe(429);
    expect(third.body.message).toMatch(/wait/i);
  });

  it("rate-limits repeated submissions from the same client", async () => {
    const config = loadConfig({
      PROOFGATE_MODE: "mock",
      ADMIN_TOKEN: ADMIN,
      ADMIN_AUTH: "token",
      HOST: "127.0.0.1",
    } as NodeJS.ProcessEnv);
    const app = createApp({
      db: openDb(":memory:"),
      primus: createMockPrimus(),
      config,
      now: () => NOW_MS,
      requestLimit: { max: 2, windowMs: 60_000, minIntervalMs: 0 },
    });
    expect((await request(app).post("/api/template-requests").send(validBody({ title: "Request number one here" }))).status).toBe(201);
    expect((await request(app).post("/api/template-requests").send(validBody({ title: "Request number two here" }))).status).toBe(201);
    const third = await request(app).post("/api/template-requests").send(validBody({ title: "Request number three" }));
    expect(third.status).toBe(429);
  });

  it("lets the owner delete a spam request and add a template directly", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/template-requests").send(validBody())).body.id as string;
    expect((await request(app).delete(`/api/admin/template-requests/${id}`)).status).toBe(401);
    expect((await request(app).delete(`/api/admin/template-requests/${id}`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/template-requests/${id}`)).status).toBe(404);

    const tid = "11111111-2222-3333-4444-555555555555";
    const added = await request(app).post("/api/admin/templates").set(auth).send({
      templateId: tid,
      title: "Steam account ownership",
      kind: "custom",
      notes: "Prove they own a Steam account.",
    });
    expect(added.status).toBe(201);
    const catalog = await request(app).get("/api/templates");
    expect(catalog.body.some((t: { templateId?: string }) => t.templateId === tid)).toBe(true);
  });
});

describe("template submissions", () => {
  const tid = "11111111-2222-4333-8333-555555555555";
  const fields = [
    { path: "$.data.followers", meaning: "Public follower count", condition: "$.data.followers >= 100", valueType: "number" },
  ];

  function submitBody(over: Record<string, unknown> = {}) {
    return {
      kind: "submission",
      title: "X account has at least 100 followers",
      description: "Proves the connected X account currently has 100 or more followers.",
      templateId: tid,
      sourceUrl: "https://api.x.com/2/users/me",
      httpMethod: "GET",
      fields,
      testSteps: "Open https://x.com/home while logged in, then start the proof in the Primus extension.",
      contactX: "alice_dev",
      contactEmail: "",
      attestedNoSecrets: true,
      ...over,
    };
  }

  function matchingAtt(over: Record<string, unknown> = {}) {
    return {
      recipient: ALICE,
      request: { url: "https://api.x.com/2/users/me", header: "{}", method: "GET", body: "" },
      reponseResolve: [{ keyName: "followers", parseType: "", parsePath: "$.data.followers" }],
      data: JSON.stringify({ followers: "150", userId: "u-99", email: "alice@example.com" }),
      attConditions: '[[{"field":"followers","op":">=","value":"100"}]]',
      timestamp: NOW_MS,
      signatures: ["0xsecret-looking-sig"],
      ...over,
    };
  }

  it("rejects a bad template id, missing fields, and a missing confirmation", async () => {
    const { app } = makeApp();
    const badId = await request(app).post("/api/template-requests").send(submitBody({ templateId: "not-a-uuid" }));
    expect(badId.status).toBe(400);
    expect(badId.body.message).toMatch(/templateId field/i);
    expect(badId.body.issues).toBeUndefined();

    const noFields = await request(app).post("/api/template-requests").send(submitBody({ fields: [] }));
    expect(noFields.status).toBe(400);

    const noCheck = await request(app).post("/api/template-requests").send(submitBody({ attestedNoSecrets: false }));
    expect(noCheck.status).toBe(400);
  });

  it("stores a submission as pending review, redacts personal sample data, and reports a host warning and fingerprint", async () => {
    const { app } = makeApp();
    const att = matchingAtt({ request: { url: "https://obscure-source.example/api/me", header: "{}", method: "GET", body: "" } });
    const created = await request(app).post("/api/template-requests").send(submitBody({
      sourceUrl: "https://obscure-source.example/api/me",
      sampleAttestation: att,
    }));
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("pending_review");
    expect(created.body.fingerprint).toMatch(/^0x[0-9a-f]+$/);
    expect(created.body.checks.uuidOk).toBe(true);
    expect(created.body.checks.hostWarning).toMatch(/don’t recognize this host/i);
    expect(created.body.checks.sample.parsed).toBe(true);
    expect(created.body.checks.sample.urlMatch).toBe(true);
    expect(created.body.checks.sample.methodMatch).toBe(true);
    expect(created.body.checks.sample.fieldsMatch).toBe(true);
    expect(created.body.checks.sample.hasPersonalData).toBe(true);
    expect(created.body.request.contactX).toBeUndefined();
    expect(JSON.stringify(created.body)).not.toMatch(/alice@example\.com/i);
    expect(JSON.stringify(created.body)).not.toMatch(/u-99/);
    expect(JSON.stringify(created.body)).not.toMatch(/0xsecret-looking-sig/);

    const id = created.body.id as string;
    const pub = await request(app).get(`/api/template-requests/${id}`);
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe("pending_review");
    expect(pub.body.kind).toBe("submission");
    expect(pub.body.fingerprint).toBe(created.body.fingerprint);
    expect(pub.body.contactEmail).toBeUndefined();
    expect(pub.body.sampleAttestation).toBeUndefined();
    expect(JSON.stringify(pub.body)).not.toMatch(/alice@example\.com/i);

    const catalog = await request(app).get("/api/templates");
    expect(catalog.body.some((t: { templateId?: string }) => t.templateId === tid)).toBe(false);

    const admin = await request(app).get(`/api/admin/template-requests/${id}`).set(auth);
    expect(admin.status).toBe(200);
    expect(admin.body.request.contactX).toBe("alice_dev");
    expect(admin.body.request.sampleAttestation).toMatch(/\[redacted\]/);
    expect(admin.body.request.sampleAttestation).not.toMatch(/alice@example\.com/i);
    expect(admin.body.request.sampleAttestation).not.toMatch(/0xsecret-looking-sig/);
  });

  it("flags a sample attestation whose URL, method, or fields do not match the declaration", async () => {
    const { app } = makeApp();
    const att = matchingAtt({
      request: { url: "https://api.x.com/2/other", header: "{}", method: "POST", body: "" },
      reponseResolve: [{ keyName: "likes", parseType: "", parsePath: "$.data.likes" }],
    });
    const created = await request(app).post("/api/template-requests").send(submitBody({ sampleAttestation: att }));
    expect(created.status).toBe(201);
    expect(created.body.checks.sample.urlMatch).toBe(false);
    expect(created.body.checks.sample.methodMatch).toBe(false);
    expect(created.body.checks.sample.fieldsMatch).toBe(false);
    expect(created.body.checks.sample.missingFields).toContain("$.data.followers");
    expect(created.body.checks.sample.fingerprintMatchesDeclared).toBe(false);
  });

  it("computes the contract fingerprint from a matching sample", async () => {
    const { app } = makeApp();
    const att = matchingAtt();
    const { fingerprintOf } = await import("../src/fingerprint.js");
    const expected = fingerprintOf({
      request: att.request,
      reponseResolve: att.reponseResolve,
    });
    const created = await request(app).post("/api/template-requests").send(submitBody({ sampleAttestation: att }));
    expect(created.status).toBe(201);
    expect(created.body.fingerprint).toBe(expected);
    expect(created.body.checks.sample.fingerprint).toBe(expected);
    expect(created.body.checks.sample.fingerprintMatchesDeclared).toBe(true);
  });

  it("approves a submission into the registry as a community template and hides it until then", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/template-requests").send(submitBody({ sampleAttestation: matchingAtt() }))).body.id as string;

    const changes = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth)
      .send({ status: "changes_requested" });
    expect(changes.status).toBe(400);

    const noted = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth)
      .send({ status: "changes_requested", ownerNote: "Please include a login URL in the test steps." });
    expect(noted.status).toBe(200);
    expect(noted.body.request.status).toBe("changes_requested");
    expect((await request(app).get("/api/templates")).body.some((t: { templateId?: string }) => t.templateId === tid)).toBe(false);

    const approved = await request(app).patch(`/api/admin/template-requests/${id}`).set(auth)
      .send({ status: "done" });
    expect(approved.status).toBe(200);
    expect(approved.body.request.status).toBe("done");

    const catalog = await request(app).get("/api/templates");
    const entry = catalog.body.find((t: { templateId?: string }) => t.templateId === tid);
    expect(entry).toBeTruthy();
    expect(entry.title).toBe("X account has at least 100 followers");
    expect(entry.source).toMatch(/Community template/);
    expect(entry.source).toMatch(/@alice_dev/);
    expect(entry.suggestedConditions).toEqual([[{ field: "followers", op: ">=", value: "100" }]]);

    const inbox = await request(app).get("/api/admin/template-requests?kind=submission").set(auth);
    expect(inbox.status).toBe(200);
    expect(inbox.body.requests).toHaveLength(1);
    expect(inbox.body.pendingCount).toBe(0);
  });

  it("opens a hidden test campaign for a submitted template", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/template-requests").send(submitBody({ sampleAttestation: matchingAtt() }))).body.id as string;
    const denied = await request(app).post(`/api/admin/template-requests/${id}/test-campaign`);
    expect(denied.status).toBe(401);

    const created = await request(app).post(`/api/admin/template-requests/${id}/test-campaign`).set(auth);
    expect(created.status).toBe(201);
    const campaignId = created.body.campaignId as string;
    expect(created.body.claimPath).toBe(`/c/${campaignId}`);

    const listed = await request(app).get("/api/campaigns");
    expect(listed.body.some((c: { id: string }) => c.id === campaignId)).toBe(false);

    const one = await request(app).get(`/api/campaigns/${campaignId}`);
    expect(one.status).toBe(200);
    expect(one.body.isTest).toBe(true);
    expect(one.body.rules[0].templateId).toBe(tid);

    const again = await request(app).post(`/api/admin/template-requests/${id}/test-campaign`).set(auth);
    expect(again.status).toBe(200);
    expect(again.body.reused).toBe(true);
    expect(again.body.campaignId).toBe(campaignId);
  });
});
