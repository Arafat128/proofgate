import request from "supertest";
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, campaignBody, makeApp, SAMPLE } from "./helpers.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

describe("campaign profile and my campaigns", () => {
  it("stores a logo and website link and rejects a bad URL", async () => {
    const { app } = makeApp();
    const created = await request(app).post("/api/campaigns").set(auth).send(campaignBody({
      logoUrl: "https://example.com/logo.png",
      websiteUrl: "https://x.com/example",
    }));
    expect(created.status).toBe(201);
    expect(created.body.logoUrl).toBe("https://example.com/logo.png");
    expect(created.body.websiteUrl).toBe("https://x.com/example");

    const bad = await request(app).post("/api/campaigns").set(auth).send(campaignBody({ logoUrl: "javascript:alert(1)" }));
    expect(bad.status).toBe(400);

    const updated = await request(app).post(`/api/campaigns/${created.body.id}/settings`).set(auth)
      .send({ websiteUrl: "https://example.com" });
    expect(updated.status).toBe(200);
    expect(updated.body.websiteUrl).toBe("https://example.com");
    expect(updated.body.logoUrl).toBe("https://example.com/logo.png");
  });

  it("lists campaigns a wallet has joined", async () => {
    const { app } = makeApp();
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody({ name: "Community drop" }))).body.id;
    expect((await request(app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: SAMPLE })).status).toBe(200);

    const mine = await request(app).get(`/api/wallets/${ALICE}/campaigns`);
    expect(mine.status).toBe(200);
    expect(mine.body.campaigns).toHaveLength(1);
    expect(mine.body.campaigns[0].id).toBe(id);
    expect(mine.body.campaigns[0].status).toBe("qualified");
    expect(mine.body.campaigns[0].savedOnChain).toBe(false);

    const empty = await request(app).get("/api/wallets/0x0000000000000000000000000000000000000001/campaigns");
    expect(empty.status).toBe(200);
    expect(empty.body.campaigns).toEqual([]);
  });
});
