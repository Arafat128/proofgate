// Regression (W4-1): Windows helper scripts must not hardcode the owner's local PC paths.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const ROOT = process.env.PG_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const scripts = [
  "start-proofgate.ps1",
  "stop-proofgate.ps1",
  "scripts/windows/ensure-public.ps1",
  "scripts/windows/start-tunnel.ps1",
  "scripts/windows/stop-tunnel.ps1",
];

describe("Windows scripts resolve paths without machine-specific locations", () => {
  for (const f of scripts) {
    it(`${f} has no hardcoded user/profile or Program Files path`, () => {
      const text = readFileSync(join(ROOT, f), "utf8");
      expect(text).not.toMatch(/[A-Za-z]:\\Users\\/i);
      expect(text).not.toMatch(/[A-Za-z]:\\Program Files/i);
    });
  }

  it("start/stop scripts derive the repo root from the script location", () => {
    for (const f of ["start-proofgate.ps1", "stop-proofgate.ps1"]) {
      expect(readFileSync(join(ROOT, f), "utf8")).toMatch(/\$PSScriptRoot/);
    }
  });
});
