import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { campaignCount, getOrganizer, insertCampaign, openDb, saveSubmission, upsertOrganizer, walletSubmissions } from "../src/db.js";
import { importDump, type ExportDump } from "../src/import-data.js";
import { ALICE, campaignBody, testDb } from "./helpers.js";

describe("export and import", () => {
  it("copies a SQLite store into the target and is safe to repeat", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pg-export-"));
    try {
      const src = join(dir, "src.sqlite");
      const out = join(dir, "dump.json");
      const sdb = openDb(src);
      const body = campaignBody();
      await insertCampaign(sdb, { id: "c1", name: body.name, description: "d", logoUrl: "", websiteUrl: "", maxAgeSeconds: 3600, startTime: 0, endTime: 0, rules: [{ campaignId: "c1", idx: 0, kind: "custom", label: "L", templateId: "t", attConditions: [[{ field: "a", op: ">", value: "1" }]], additionParams: null, fingerprint: null, conditionsHash: null, passKey: null, passValue: null, sourceKey: null }], ownerWallet: ALICE }, 1_800_000_000_000);
      await saveSubmission(sdb, { campaignId: "c1", ruleIdx: 0, wallet: ALICE.toLowerCase(), sourceId: "0xabc", status: "verified", reason: null, attestation: "{}", checks: [{ ok: true }], txHash: "", createdAt: 1_800_000_000_500 });
      await upsertOrganizer(sdb, ALICE, 1_800_000_000_000);
      await sdb.close();

      execFileSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "../scripts/export-data.mjs"), src, out]);
      const dump = JSON.parse(readFileSync(out, "utf8")) as ExportDump;
      expect(dump.tables.campaigns?.rows).toHaveLength(1);

      const target = testDb();
      const dry = await importDump(target, dump, { dryRun: true });
      expect(dry.find((r) => r.table === "campaigns")?.inserted).toBe(0);
      expect(await campaignCount(target)).toBe(0);

      const first = await importDump(target, dump);
      expect(first.find((r) => r.table === "campaigns")?.inserted).toBe(1);
      expect(first.find((r) => r.table === "submissions")?.inserted).toBe(1);
      expect(await campaignCount(target)).toBe(1);
      expect((await walletSubmissions(target, "c1", ALICE))[0]?.sourceId).toBe("0xabc");
      expect((await getOrganizer(target, ALICE))?.status).toBe("active");

      const again = await importDump(target, dump);
      expect(again.every((r) => r.inserted === 0)).toBe(true);
      expect(await campaignCount(target)).toBe(1);
      await target.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
