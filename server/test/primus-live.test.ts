import { ethers } from "ethers";
import { describe, expect, it } from "vitest";
import { createLivePrimus } from "../src/primus.js";

// Offline: uses a throwaway random key, so no real secret is involved. Verifies our wrapper drives the
// official SDK the way the production-example server does and produces a signature that recovers to the key.
describe("live Primus wrapper (offline, throwaway key)", () => {
  it("signs requests with the app key and embeds server-chosen fields", async () => {
    const w = ethers.Wallet.createRandom();
    const primus = await createLivePrimus({ PRIMUS_APP_ID: "test-app", PRIMUS_APP_SECRET: w.privateKey });
    const signed = JSON.parse(
      await primus.signRequest({
        templateId: "tmpl-1",
        address: w.address,
        attConditions: [[{ field: "x", op: ">", value: "1" }]],
        additionParams: '{"a":1}',
      }),
    );
    expect(signed.attRequest.appId).toBe("test-app");
    expect(signed.attRequest.attTemplateID).toBe("tmpl-1");
    expect(signed.attRequest.attConditions).toEqual([[{ field: "x", op: ">", value: "1" }]]);
    expect(signed.attRequest.additionParams).toBe('{"a":1}');
    const requestStr = JSON.stringify(signed.attRequest);
    const recovered = ethers.utils.verifyMessage(ethers.utils.keccak256(new TextEncoder().encode(requestStr)), signed.appSignature);
    expect(recovered).toBe(w.address);
  }, 30_000);
});
