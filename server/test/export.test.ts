import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createMockPrimus } from "../src/primus.js";
import { buildMerkle, toCsv } from "../src/exporter.js";
import { ADMIN, ALICE, BOB, binanceAtt, campaignBody, makeApp, testDb } from "./helpers.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";

const auth = { Authorization: `Bearer ${ADMIN}` };

async function withEligible() {
  const t = makeApp();
  const id = (await request(t.app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
  await request(t.app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAtt(ALICE, "uid-1") });
  await request(t.app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: BOB, attestation: binanceAtt(BOB, "uid-2") });
  return { ...t, id };
}

describe("step 3: allowlist export", () => {
  it("requires admin", async () => {
    const { app, id } = await withEligible();
    expect((await request(app).get(`/api/campaigns/${id}/export.csv`)).status).toBe(401);
    expect((await request(app).get(`/api/campaigns/${id}/export.json`)).status).toBe(401);
  });

  it("exports eligible wallets as CSV (checksummed addresses)", async () => {
    const { app, id } = await withEligible();
    const r = await request(app).get(`/api/campaigns/${id}/export.csv`).set(auth);
    expect(r.status).toBe(200);
    expect(r.headers["x-proofgate-source"]).toBe("offchain");
    expect(r.text.trim().split("\n")).toEqual(["address,rules_proven,total_rules", `${BOB},1,1`, `${ALICE},1,1`]);
  });

  it("only exports wallets that proved every rule", async () => {
    const t = makeApp();
    const body = campaignBody();
    body.rules.push({ ...body.rules[0]!, label: "second rule" });
    const id = (await request(t.app).post("/api/campaigns").set(auth).send(body)).body.id as string;
    await request(t.app).post(`/api/campaigns/${id}/rules/0/submit`).send({ address: ALICE, attestation: binanceAtt(ALICE, "uid-1") });
    const r = await request(t.app).get(`/api/campaigns/${id}/export.csv`).set(auth);
    expect(r.text.trim().split("\n")).toEqual(["address,rules_proven,total_rules"]);
  });

  it("exports a Merkle root with verifiable proofs (OpenZeppelin StandardMerkleTree)", async () => {
    const { app, id } = await withEligible();
    const r = await request(app).get(`/api/campaigns/${id}/export.json`).set(auth);
    expect(r.body.count).toBe(2);
    for (const leaf of r.body.leaves) {
      expect(StandardMerkleTree.verify(r.body.merkle.root, ["address"], [leaf.address], leaf.proof)).toBe(true);
    }
  });

  it("prefers the on-chain allowlist when a chain reader and chain id are present", async () => {
    const config = loadConfig({ PROOFGATE_MODE: "mock", ADMIN_TOKEN: ADMIN } as NodeJS.ProcessEnv);
    const db = testDb();
    const chain = { eligible: async (n: number) => (n === 7 ? [BOB.toLowerCase() as `0x${string}`] : []) };
    const app = createApp({ db, primus: createMockPrimus(), config, chain, now: () => 1_800_000_000_000 });
    const id = (await request(app).post("/api/campaigns").set(auth).send(campaignBody())).body.id as string;
    // link not exposed yet via API in this test: set directly
    await db.prepare("UPDATE campaigns SET chain_campaign_id = 7 WHERE id = ?").run(id);
    const r = await request(app).get(`/api/campaigns/${id}/export.csv`).set(auth);
    expect(r.headers["x-proofgate-source"]).toBe("onchain");
    expect(r.text.trim().split("\n")[1]).toBe(`${BOB},1,1`);
  });

  it("builds empty and deduplicated trees safely, and escapes CSV", () => {
    expect(buildMerkle([]).root).toBeNull();
    expect(buildMerkle([ALICE, ALICE.toLowerCase()]).count).toBe(1);
    expect(toCsv([{ address: 'a,"b', rulesProven: 1, totalRules: 1 }])).toContain('"a,""b"');
  });
});
