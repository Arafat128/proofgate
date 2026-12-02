import request from "supertest";
import { describe, expect, it } from "vitest";
import { campaignPhase } from "../src/schedule.js";
import { ADMIN, ALICE, campaignBody, makeApp, SAMPLE } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("campaign schedule window", () => {
  it("classifies scheduled, live, and ended", () => {
    expect(campaignPhase({ startTime: 0, endTime: 0 }, 1_800_000_000_000)).toBe("live");
    expect(campaignPhase({ startTime: 2_000_000_000, endTime: 0 }, 1_800_000_000_000)).toBe("scheduled");
    expect(campaignPhase({ startTime: 0, endTime: 1_700_000_000 }, 1_800_000_000_000)).toBe("ended");
  });

  it("blocks proving before start and after end, and allows Start now / End now", async () => {
    const { app } = makeApp();
    const future = Math.floor(1_800_000_000_000 / 1000) + 3600;
    const created = await request(app).post("/api/campaigns").set(auth).send(campaignBody({ startTime: future, endTime: 0 }));
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect(created.body.startTime).toBe(future);

    const tooEarly = await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.phase).toBe("scheduled");
    expect(tooEarly.body.message).toMatch(/not opened/i);

    const earlySubmit = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
    expect(earlySubmit.status).toBe(409);
    expect(earlySubmit.body.phase).toBe("scheduled");

    const started = await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ action: "start-now" });
    expect(started.status).toBe(200);
    expect(started.body.startTime).toBe(0);
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE })).status).toBe(200);

    const ended = await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ action: "end-now" });
    expect(ended.status).toBe(200);
    expect(ended.body.endTime).toBeGreaterThan(0);
    const after = await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE });
    expect(after.status).toBe(409);
    expect(after.body.phase).toBe("ended");
    expect(after.body.message).toMatch(/closed/i);
  });

  it("rejects an end time that is not after the start", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id;
    const bad = await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ startTime: 200, endTime: 100 });
    expect(bad.status).toBe(400);
  });
});

describe("delete list", () => {
  it("removes the campaign, its claims, and returns a friendly gone message", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id;
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE })).status).toBe(200);

    const del = await request(app).delete(`/api/campaigns/${id}`).set(auth);
    expect(del.status).toBe(200);
    expect(del.body.ok).toBe(true);
    expect(del.body.closedOnChain).toBeNull();

    const gone = await request(app).get(`/api/campaigns/${id}`);
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe("removed");
    expect(gone.body.message).toBe("This campaign was removed.");
    expect((await request(app).get("/api/campaigns")).body.find((c: { id: string }) => c.id === id)).toBeUndefined();
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: ALICE })).status).toBe(404);
  });
});
