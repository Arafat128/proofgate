// Regression (W4-2): the contract accepts a claim while block.timestamp <= endTime
// (ProofGate.sol claim: reverts only when block.timestamp > c.endTime). Server and web must agree.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const ROOT = process.env.PG_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const T = 2_000_000_000; // endTime, unix seconds

for (const [label, rel] of [["server", "server/src/schedule.ts"], ["web", "web/src/lib/schedule.ts"]] as const) {
  describe(`${label} campaignPhase vs contract end boundary`, () => {
    it("is still live at exactly endTime (contract accepts)", async () => {
      const { campaignPhase } = await import(join(ROOT, rel));
      expect(campaignPhase({ startTime: 0, endTime: T }, T * 1000)).toBe("live");
      expect(campaignPhase({ startTime: 0, endTime: T }, T * 1000 + 999)).toBe("live");
    });
    it("is ended after endTime and live before it; no end when endTime = 0", async () => {
      const { campaignPhase } = await import(join(ROOT, rel));
      expect(campaignPhase({ startTime: 0, endTime: T }, (T + 1) * 1000)).toBe("ended");
      expect(campaignPhase({ startTime: 0, endTime: T }, (T - 1) * 1000)).toBe("live");
      expect(campaignPhase({ startTime: 0, endTime: 0 }, (T + 10) * 1000)).toBe("live");
      expect(campaignPhase({ startTime: T + 5, endTime: 0 }, T * 1000)).toBe("scheduled");
    });
  });
}
