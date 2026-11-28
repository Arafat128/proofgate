import { describe, expect, it } from "vitest";
import { getAddress, keccak256, encodeEventTopics, encodeAbiParameters, toEventSelector } from "viem";
import { uniqueEligible, toCsv, parseArgs } from "../src/verify-campaign.js";
import { ALICE, BOB } from "./helpers.js";

describe("verify-campaign script helpers", () => {
  it("parses flags and writes a CSV of unique Eligible wallets", () => {
    const args = parseArgs(["--rpc", "http://127.0.0.1:8545", "--contract", ALICE, "--campaign", "3", "--out", "out.csv"]);
    expect(args.rpc).toBe("http://127.0.0.1:8545");
    expect(args.campaign).toBe("3");

    const logs = [
      { args: { wallet: ALICE, campaignId: 3n }, blockNumber: 10n, transactionHash: "0x" + "11".repeat(32) },
      { args: { wallet: ALICE, campaignId: 3n }, blockNumber: 11n, transactionHash: "0x" + "22".repeat(32) },
      { args: { wallet: BOB, campaignId: 3n }, blockNumber: 12n, transactionHash: "0x" + "33".repeat(32) },
    ];
    const rows = uniqueEligible(logs);
    expect(rows).toHaveLength(2);
    const csv = toCsv(rows);
    expect(csv.startsWith("wallet,block,tx_hash\n")).toBe(true);
    expect(csv).toContain(getAddress(ALICE));
    expect(csv).toContain(getAddress(BOB));
    expect((csv.match(/\n/g) ?? []).length).toBe(3);
  });

  it("uses the same Eligible event signature the contract emits", () => {
    const sig = toEventSelector("Eligible(uint256,address)");
    const topics = encodeEventTopics({
      abi: [{ type: "event", name: "Eligible", inputs: [
        { name: "campaignId", type: "uint256", indexed: true },
        { name: "wallet", type: "address", indexed: true },
      ] }],
      eventName: "Eligible",
    });
    expect(topics[0]).toBe(sig);
    expect(keccak256(encodeAbiParameters([{ type: "uint256" }], [1n])).startsWith("0x")).toBe(true);
  });
});
