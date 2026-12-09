import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = process.env.PG_FIXTURE_DIR ?? path.join(ROOT, "fixtures");
import { createPublicClient, createWalletClient, http, formatEther, decodeErrorResult, formatGwei } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

function loadEnv(p) {
  const out = {};
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[t.slice(0, i).trim()] = v;
  }
  return out;
}

function toAtt(raw) {
  return {
    recipient: raw.recipient,
    request: {
      url: raw.request.url,
      header: raw.request.header ?? "",
      method: raw.request.method,
      body: raw.request.body ?? "",
    },
    reponseResolve: (raw.reponseResolve ?? []).map((r) => ({
      keyName: r.keyName,
      parseType: r.parseType ?? "",
      parsePath: r.parsePath,
    })),
    data: raw.data,
    attConditions: raw.attConditions,
    timestamp: BigInt(raw.timestamp),
    additionParams: raw.additionParams ?? "",
    attestors: (raw.attestors ?? []).map((a) => ({
      attestorAddr: a.attestorAddr,
      url: a.url ?? "",
    })),
    signatures: raw.signatures,
  };
}

const env = { ...loadEnv(path.join(ROOT, ".env")), ...loadEnv(path.join(ROOT, ".env.deployer")) };
const rpc = env.BSC_TESTNET_RPC;
const contract = env.PROOFGATE_CONTRACT_ADDRESS;
let key = env.DEPLOYER_PRIVATE_KEY;
if (!rpc || !contract || !key) {
  console.error("missing required env");
  process.exit(1);
}
if (!key.startsWith("0x")) key = "0x" + key;

const abi = JSON.parse(fs.readFileSync(path.join(ROOT, "web/src/abi/ProofGate.json"), "utf8"));
const args = JSON.parse(fs.readFileSync(path.join(FIXTURES, "onchain-args.json"), "utf8"));
const account = privateKeyToAccount(key);
const publicClient = createPublicClient({ chain: bscTestnet, transport: http(rpc) });
const walletClient = createWalletClient({ account, chain: bscTestnet, transport: http(rpc) });

const balBefore = await publicClient.getBalance({ address: account.address });
const gasPrice = await publicClient.getGasPrice();
const countBefore = await publicClient.readContract({ address: contract, abi, functionName: "campaignCount" });
console.log(`deployer=${account.address} balance=${formatEther(balBefore)} tBNB gasPrice=${formatGwei(gasPrice)} gwei campaignCount=${countBefore}`);

const createArgs = [
  args.metadataURI,
  BigInt(args.startTime),
  BigInt(args.endTime),
  Number(args.maxAge),
  args.rules.map((r) => ({
    fingerprint: r.fingerprint,
    conditionsHash: r.conditionsHash,
    passKey: r.passKey ?? "",
    passValueHash: r.passValueHash,
    sourceKey: r.sourceKey ?? "",
  })),
];

const gas = await publicClient.estimateContractGas({
  address: contract,
  abi,
  functionName: "createCampaign",
  args: createArgs,
  account,
});
const cost = gas * gasPrice;
const cap = 10n ** 16n; // 0.01 tBNB
console.log(`estimate gas=${gas} cost=${formatEther(cost)} tBNB`);
if (cost > cap) {
  console.error("abort: estimated cost above 0.01 tBNB cap");
  process.exit(1);
}

const hash = await walletClient.writeContract({
  address: contract,
  abi,
  functionName: "createCampaign",
  args: createArgs,
  gas,
});
console.log("publish tx=" + hash);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log(`receipt status=${receipt.status} block=${receipt.blockNumber} gasUsed=${receipt.gasUsed}`);
if (receipt.status !== "success") {
  console.error("publish failed");
  process.exit(1);
}

const created = receipt.logs
  .map((log) => {
    try { return publicClient.decodeEventLog({ abi, data: log.data, topics: log.topics }); }
    catch { return null; }
  })
  .find((e) => e && e.eventName === "CampaignCreated");
const chainId = created ? Number(created.args.campaignId) : Number(countBefore) + 1;
console.log(`chainCampaignId=${chainId} ruleCount=${created?.args?.ruleCount ?? "?"} metadata=${created?.args?.metadataURI ?? "?"}`);

const onchain = await publicClient.readContract({ address: contract, abi, functionName: "getCampaign", args: [BigInt(chainId)] });
const rules = await publicClient.readContract({ address: contract, abi, functionName: "getRules", args: [BigInt(chainId)] });
const campMatch =
  onchain.metadataURI === args.metadataURI &&
  Number(onchain.startTime) === args.startTime &&
  Number(onchain.endTime) === args.endTime &&
  Number(onchain.maxAge) === args.maxAge &&
  Number(onchain.ruleCount) === args.rules.length &&
  onchain.closed === false;
console.log(`onchain campaign match=${campMatch} start=${onchain.startTime} end=${onchain.endTime} maxAge=${onchain.maxAge} ruleCount=${onchain.ruleCount} closed=${onchain.closed} creator=${onchain.creator}`);
for (let i = 0; i < rules.length; i++) {
  const r = rules[i];
  const exp = args.rules[i];
  const ok =
    r.fingerprint.toLowerCase() === exp.fingerprint.toLowerCase() &&
    r.conditionsHash.toLowerCase() === exp.conditionsHash.toLowerCase() &&
    r.passKey === exp.passKey &&
    r.passValueHash.toLowerCase() === exp.passValueHash.toLowerCase() &&
    r.sourceKey === exp.sourceKey;
  console.log(`onchain rule ${i} match=${ok} fp=${r.fingerprint} ch=${r.conditionsHash} passKey=${JSON.stringify(r.passKey)} sourceKey=${JSON.stringify(r.sourceKey)}`);
}

fs.writeFileSync(path.join(FIXTURES, "publish.json"), JSON.stringify({
  tx: hash,
  chainCampaignId: chainId,
  block: receipt.blockNumber.toString(),
  gasUsed: receipt.gasUsed.toString(),
  explorer: `https://testnet.bscscan.com/tx/${hash}`,
}, null, 2));

const attFiles = [0, 1, 2].map((i) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `att-rule-${i}.json`), "utf8")));
const user = attFiles[0].recipient;
console.log(`simulate as ${user.slice(0, 6)}…${user.slice(-4)}`);

async function simulate(idx, att, accountAddr, label = "") {
  try {
    await publicClient.simulateContract({
      address: contract,
      abi,
      functionName: "claim",
      args: [BigInt(chainId), idx, toAtt(att)],
      account: accountAddr,
    });
    console.log(`simulate rule ${idx}${label} PASS`);
    return true;
  } catch (e) {
    const err = e;
    let reason = err.shortMessage || err.message || String(e);
    if (err.data) {
      try {
        const dec = decodeErrorResult({ abi, data: err.data });
        reason = dec.errorName + (dec.args?.length ? " " + dec.args.join(",") : "");
      } catch {}
    }
    // strip any 64+ hex blobs that might be keys
    reason = String(reason).replace(/0x[a-fA-F0-9]{64,}/g, "0x…");
    console.log(`simulate rule ${idx}${label} FAIL ${reason}`);
    return false;
  }
}

for (let i = 0; i < 3; i++) {
  await simulate(i, attFiles[i], user);
}

// Negative: second wallet reusing the user's attestation should be WrongRecipient (can't hit SourceAlreadyClaimed without a second signed att).
const other = "0x0000000000000000000000000000000000000b0b";
await simulate(0, attFiles[0], other, " other-wallet-same-att");

const balAfter = await publicClient.getBalance({ address: account.address });
console.log(`deployer after=${formatEther(balAfter)} tBNB spent=${formatEther(balBefore - balAfter)} tBNB`);
