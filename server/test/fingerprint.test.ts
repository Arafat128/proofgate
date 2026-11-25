import { describe, expect, it } from "vitest";
import { fingerprintOf } from "../src/fingerprint.js";
import { SAMPLE, binanceAtt, ALICE } from "./helpers.js";

describe("fingerprint", () => {
  it("is stable and only depends on request shape (not data/recipient/time)", () => {
    const a = fingerprintOf(SAMPLE);
    const b = fingerprintOf(binanceAtt(ALICE, "other-user", 5, { data: "{}" }));
    expect(a).toBe(b);
  });

  it("changes when url, method or parsePath change", () => {
    const base = fingerprintOf(SAMPLE);
    expect(fingerprintOf({ ...SAMPLE, request: { ...SAMPLE.request, url: SAMPLE.request.url + "?x=1" } })).not.toBe(base);
    expect(fingerprintOf({ ...SAMPLE, request: { ...SAMPLE.request, method: "POST" } })).not.toBe(base);
    expect(
      fingerprintOf({ ...SAMPLE, reponseResolve: [{ ...SAMPLE.reponseResolve[0]!, parsePath: "$.other" }] }),
    ).not.toBe(base);
  });

  // Cross-checked against Solidity: contracts/test/ProofGate.t.sol::test_fingerprint_knownVector uses the same inputs.
  it("matches the on-chain vector", () => {
    expect(fingerprintOf(SAMPLE)).toBe("0x8c59655a37ea1517b84e6f564066efe26ab29864bbecc34369db6b5c5ca81c0b");
  });
});
