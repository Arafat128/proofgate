// Regression: POST /settings must validate the new time window before writing any field.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, makeApp, campaignBody } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("W2 settings rejected with 400 must not change the campaign", () => {
  it("invalid end/start leaves maxAgeSeconds and description unchanged", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody({ description: "original" }))).body.id as string;
    const before = (await request(app).get(`/api/campaigns/${id}`)).body;
    const r = await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ maxAgeSeconds: 7200, description: "changed", startTime: 100, endTime: 50 });
    expect(r.status).toBe(400);
    const after = (await request(app).get(`/api/campaigns/${id}`)).body;
    expect(after.maxAgeSeconds).toBe(before.maxAgeSeconds);
    expect(after.description).toBe("original");
  });

  it("valid settings still apply", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody({ description: "original" }))).body.id as string;
    const r = await request(app).post(`/api/campaigns/${id}/settings`).set(auth).send({ maxAgeSeconds: 7200, description: "changed", startTime: 100, endTime: 500 });
    expect(r.status).toBe(200);
    const after = (await request(app).get(`/api/campaigns/${id}`)).body;
    expect(after.maxAgeSeconds).toBe(7200);
    expect(after.description).toBe("changed");
    expect(after.startTime).toBe(100);
    expect(after.endTime).toBe(500);
  });
});
