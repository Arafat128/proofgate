import request from "supertest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { ADMIN, campaignBody, makeApp, siweSignIn } from "./helpers.js";

function account() {
  return privateKeyToAccount(generatePrivateKey());
}

describe("campaign ownership (IDOR)", () => {
  it("lets a project see and manage only its own campaigns", async () => {
    const owner = account();
    const other = account();
    const { app } = makeApp();
    const a = await siweSignIn(app, owner);
    const b = await siweSignIn(app, other);

    const created = await request(app).post("/api/campaigns").set(a.auth).send(campaignBody({ name: "Owner drop" }));
    expect(created.status).toBe(201);
    expect(created.body.ownerWallet.toLowerCase()).toBe(owner.address.toLowerCase());
    const id = created.body.id as string;

    const otherCamp = await request(app).post("/api/campaigns").set(b.auth).send(campaignBody({ name: "Other drop" }));
    expect(otherCamp.status).toBe(201);

    const mine = await request(app).get("/api/projects/campaigns").set(a.auth);
    expect(mine.status).toBe(200);
    const names = (mine.body as { name: string }[]).map((c) => c.name);
    expect(names).toContain("Owner drop");
    expect(names).not.toContain("Other drop");

    const stealSettings = await request(app).post(`/api/campaigns/${id}/settings`).set(b.auth).send({ showPublicHandle: true });
    expect(stealSettings.status).toBe(403);
    const stealDelete = await request(app).delete(`/api/campaigns/${id}`).set(b.auth);
    expect(stealDelete.status).toBe(403);
    const stealExport = await request(app).get(`/api/campaigns/${id}/export.csv`).set(b.auth);
    expect(stealExport.status).toBe(403);
    const stealResults = await request(app).get(`/api/campaigns/${id}/results`).set(b.auth);
    expect(stealResults.status).toBe(403);
    const stealArgs = await request(app).get(`/api/campaigns/${id}/onchain-args`).set(b.auth);
    expect(stealArgs.status).toBe(403);

    expect((await request(app).delete(`/api/campaigns/${id}`).set(a.auth)).status).toBe(200);
  });

  it("keeps unowned legacy campaigns manageable only by a program admin", async () => {
    const org = account();
    const admin = account();
    const { app } = makeApp({ SUPER_ADMINS: admin.address });
    const emergency = await request(app).post("/api/campaigns").set({ Authorization: `Bearer ${ADMIN}` }).send(campaignBody({ name: "Legacy drop" }));
    expect(emergency.status).toBe(201);
    expect(emergency.body.ownerWallet).toBeNull();
    const id = emergency.body.id as string;

    const project = await siweSignIn(app, org);
    expect((await request(app).delete(`/api/campaigns/${id}`).set(project.auth)).status).toBe(403);
    const listed = await request(app).get("/api/projects/campaigns").set(project.auth);
    expect((listed.body as { id: string }[]).some((c) => c.id === id)).toBe(false);

    const superSess = await siweSignIn(app, admin);
    const all = await request(app).get("/api/projects/campaigns").set(superSess.auth);
    expect((all.body as { id: string }[]).some((c) => c.id === id)).toBe(true);
    expect((await request(app).delete(`/api/campaigns/${id}`).set(superSess.auth)).status).toBe(200);
  });

  it("keeps the template request inbox and organizer list limited to program admins", async () => {
    const org = account();
    const admin = account();
    const { app } = makeApp({ SUPER_ADMINS: admin.address });
    const project = await siweSignIn(app, org);
    const superSess = await siweSignIn(app, admin);

    expect((await request(app).get("/api/admin/template-requests").set(project.auth)).status).toBe(403);
    expect((await request(app).get("/api/admin/organizers").set(project.auth)).status).toBe(403);
    expect((await request(app).get("/api/admin/template-requests").set(superSess.auth)).status).toBe(200);
    expect((await request(app).get("/api/admin/organizers").set(superSess.auth)).status).toBe(200);

    const publicList = await request(app).get("/api/campaigns");
    expect(publicList.status).toBe(200);
  });
});
