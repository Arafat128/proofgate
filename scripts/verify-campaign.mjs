#!/usr/bin/env node
/**
 * Independent ProofGate allowlist verifier.
 *
 * Reads Eligible (and optionally RuleProven) events from the campaign contract
 * via a public RPC — not the ProofGate server — and writes a CSV.
 *
 * Usage:
 *   node scripts/verify-campaign.mjs \
 *     --rpc https://bsc-testnet-rpc.publicnode.com \
 *     --contract 0xYourProofGate \
 *     --campaign 1 \
 *     --out eligible.csv
 *
 * Optional: --from <block>  --to <block>  --json out.json
 */
import { createPublicClient, defineChain, http, parseAbiItem, getAddress } from "viem";
import { writeFileSync } from "node:fs";

const ELIGIBLE = parseAbiItem("event Eligible(uint256 indexed campaignId, address indexed wallet)");
const RULE_PROVEN = parseAbiItem(
  "event RuleProven(uint256 indexed campaignId, address indexed wallet, uint8 indexed ruleIndex, bytes32 sourceId)",
);

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    out[key] = val;
  }
  return out;
}

export function toCsv(rows) {
  const esc = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  return ["wallet,block,tx_hash", ...rows.map((r) => [esc(r.wallet), r.block, esc(r.txHash)].join(","))].join("\n") + "\n";
}

export function uniqueEligible(logs) {
  const byWallet = new Map();
  for (const log of logs) {
    const wallet = getAddress(log.args.wallet);
    if (!byWallet.has(wallet)) {
      byWallet.set(wallet, { wallet, block: Number(log.blockNumber), txHash: log.transactionHash });
    }
  }
  return [...byWallet.values()].sort((a, b) => a.wallet.localeCompare(b.wallet));
}

function chainFromRpc(rpc, chainId) {
  const id = Number(chainId || 97);
  return defineChain({
    id,
    name: id === 56 ? "BNB Smart Chain" : "BNB Smart Chain Testnet",
    nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
}

export async function collectEligible(client, { contract, campaignId, fromBlock, toBlock }) {
  const logs = await client.getLogs({
    address: contract,
    event: ELIGIBLE,
    args: { campaignId: BigInt(campaignId) },
    fromBlock: fromBlock !== undefined ? BigInt(fromBlock) : 0n,
    toBlock: toBlock !== undefined ? BigInt(toBlock) : "latest",
  });
  return uniqueEligible(logs);
}

export async function collectRuleProven(client, { contract, campaignId, fromBlock, toBlock }) {
  const logs = await client.getLogs({
    address: contract,
    event: RULE_PROVEN,
    args: { campaignId: BigInt(campaignId) },
    fromBlock: fromBlock !== undefined ? BigInt(fromBlock) : 0n,
    toBlock: toBlock !== undefined ? BigInt(toBlock) : "latest",
  });
  return logs.map((log) => ({
    wallet: getAddress(log.args.wallet),
    ruleIndex: Number(log.args.ruleIndex),
    accountHash: log.args.sourceId,
    block: Number(log.blockNumber),
    txHash: log.transactionHash,
  }));
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.rpc || !args.contract || args.campaign === undefined) {
    console.error("Usage: node scripts/verify-campaign.mjs --rpc <url> --contract 0x… --campaign <id> [--out eligible.csv] [--json eligible.json]");
    process.exit(1);
  }
  const client = createPublicClient({
    chain: chainFromRpc(args.rpc, args["chain-id"]),
    transport: http(args.rpc),
  });
  const opts = {
    contract: getAddress(args.contract),
    campaignId: args.campaign,
    fromBlock: args.from,
    toBlock: args.to,
  };
  const rows = await collectEligible(client, opts);
  const csv = toCsv(rows);
  if (args.out) writeFileSync(args.out, csv);
  else process.stdout.write(csv);
  if (args.json) {
    const proven = await collectRuleProven(client, opts);
    writeFileSync(args.json, JSON.stringify({ campaign: Number(args.campaign), count: rows.length, eligible: rows, ruleProven: proven }, null, 2));
  }
  return rows;
}

const isMain = process.argv[1] && /verify-campaign\.mjs$/.test(process.argv[1].replaceAll("\\", "/"));
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
