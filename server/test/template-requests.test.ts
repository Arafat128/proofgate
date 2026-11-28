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
