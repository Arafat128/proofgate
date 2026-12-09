import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = process.env.PG_FIXTURE_DIR ?? path.join(ROOT, "fixtures");
import {
  createPublicClient, createWalletClient, http, formatEther, formatGwei,
  decodeErrorResult, encodeDeployData,
} from "viem";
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
    request: { url: raw.request.url, header: raw.request.header ?? "", method: raw.request.method, body: raw.request.body ?? "" },
    reponseResolve: (raw.reponseResolve ?? []).map((r) => ({ keyName: r.keyName, parseType: r.parseType ?? "", parsePath: r.parsePath })),
    data: raw.data,
    attConditions: raw.attConditions,
    timestamp: BigInt(raw.timestamp),
    additionParams: raw.additionParams ?? "",
    attestors: (raw.attestors ?? []).map((a) => ({ attestorAddr: a.attestorAddr, url: a.url ?? "" })),
    signatures: raw.signatures,
  };
}

const PRODUCTION_ATTESTOR = "0x5Ed3176045F68617B0958a61ac1868875C98C14d";
const COST_CAP = 2n * 10n ** 16n; // 0.02 tBNB for the whole rollout

const env = { ...loadEnv(path.join(ROOT, ".env")), ...loadEnv(path.join(ROOT, ".env.deployer")) };
let key = env.DEPLOYER_PRIVATE_KEY;
if (!env.BSC_TESTNET_RPC || !key) { console.error("missing required env"); process.exit(1); }
if (!key.startsWith("0x")) key = "0x" + key;

const liteArt = JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/out/PrimusZKTLSLite.sol/PrimusZKTLSLite.json"), "utf8"));
const gateArt = JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/out/ProofGate.sol/ProofGate.json"), "utf8"));
const args = JSON.parse(fs.readFileSync(path.join(FIXTURES, "onchain-args.json"), "utf8"));
const att0 = JSON.parse(fs.readFileSync(path.join(FIXTURES, "att-rule-0.json"), "utf8"));
const attestorUrl = att0.attestors?.[0]?.url || "https://primuslabs.org";

const account = privateKeyToAccount(key);
const publicClient = createPublicClient({ chain: bscTestnet, transport: http(env.BSC_TESTNET_RPC) });
const walletClient = createWalletClient({ account, chain: bscTestnet, transport: http(env.BSC_TESTNET_RPC) });

const balBefore = await publicClient.getBalance({ address: account.address });
const gasPrice = await publicClient.getGasPrice();
console.log(`deployer=${account.address} balance=${formatEther(balBefore)} tBNB gasPrice=${formatGwei(gasPrice)} gwei`);

async function sendTx(label, hash) {
  console.log(`${label} tx=${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${label} status=${receipt.status} gasUsed=${receipt.gasUsed} block=${receipt.blockNumber}`);
  if (receipt.status !== "success") throw new Error(`${label} failed`);
  return receipt;
}

const liteBytecode = liteArt.bytecode.object;
const liteAbi = liteArt.abi;
const liteDeployData = encodeDeployData({
  abi: liteAbi,
  bytecode: liteBytecode,
  args: [[{ attestorAddr: PRODUCTION_ATTESTOR, url: attestorUrl }]],
});
const liteGas = await publicClient.estimateGas({ account, data: liteDeployData });
console.log(`estimate lite gas=${liteGas} cost=${formatEther(liteGas * gasPrice)} tBNB`);
if (liteGas * gasPrice > COST_CAP) { console.error("abort: lite deploy above cap"); process.exit(1); }

const liteHash = await walletClient.deployContract({
  abi: liteAbi,
  bytecode: liteBytecode,
  args: [[{ attestorAddr: PRODUCTION_ATTESTOR, url: attestorUrl }]],
  gas: liteGas,
});
const liteReceipt = await sendTx("lite", liteHash);
const liteAddr = liteReceipt.contractAddress;
if (!liteAddr) throw new Error("no lite address");
console.log(`lite=${liteAddr}`);

// Confirm the new verifier accepts the real attestation before spending more gas.
try {
  await publicClient.readContract({ address: liteAddr, abi: liteAbi, functionName: "verifyAttestation", args: [toAtt(att0)] });
  console.log("lite.verifyAttestation PASS (rule 0)");
} catch (e) {
  console.error("lite.verifyAttestation FAIL", (e.shortMessage || e.message || "").split("\n")[0]);
  process.exit(1);
}

const gateAbi = gateArt.abi;
const gateBytecode = gateArt.bytecode.object;
const gateDeployData = encodeDeployData({ abi: gateAbi, bytecode: gateBytecode, args: [liteAddr] });
const gateGas = await publicClient.estimateGas({ account, data: gateDeployData });
console.log(`estimate gate gas=${gateGas} cost=${formatEther(gateGas * gasPrice)} tBNB`);
if (gateGas * gasPrice > COST_CAP) { console.error("abort: gate deploy above cap"); process.exit(1); }

const gateHash = await walletClient.deployContract({
  abi: gateAbi,
  bytecode: gateBytecode,
  args: [liteAddr],
  gas: gateGas,
});
const gateReceipt = await sendTx("gate", gateHash);
const gateAddr = gateReceipt.contractAddress;
if (!gateAddr) throw new Error("no gate address");
console.log(`gate=${gateAddr}`);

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
const createGas = await publicClient.estimateContractGas({ address: gateAddr, abi: gateAbi, functionName: "createCampaign", args: createArgs, account });
console.log(`estimate createCampaign gas=${createGas} cost=${formatEther(createGas * gasPrice)} tBNB`);
const createHash = await walletClient.writeContract({ address: gateAddr, abi: gateAbi, functionName: "createCampaign", args: createArgs, gas: createGas });
const createReceipt = await sendTx("createCampaign", createHash);
const created = createReceipt.logs.map((log) => {
  try { return publicClient.decodeEventLog({ abi: gateAbi, data: log.data, topics: log.topics }); }
  catch { return null; }
}).find((e) => e && e.eventName === "CampaignCreated");
const chainId = created ? Number(created.args.campaignId) : 1;
console.log(`chainCampaignId=${chainId}`);

const onchain = await publicClient.readContract({ address: gateAddr, abi: gateAbi, functionName: "getCampaign", args: [BigInt(chainId)] });
const rules = await publicClient.readContract({ address: gateAddr, abi: gateAbi, functionName: "getRules", args: [BigInt(chainId)] });
const campMatch =
  onchain.metadataURI === args.metadataURI &&
  Number(onchain.maxAge) === args.maxAge &&
  Number(onchain.ruleCount) === args.rules.length &&
  String(onchain.verifier ?? "") === ""; // no verifier field on campaign
console.log(`onchain campaign uri=${onchain.metadataURI} maxAge=${onchain.maxAge} ruleCount=${onchain.ruleCount} start=${onchain.startTime} end=${onchain.endTime} closed=${onchain.closed}`);
let rulesMatch = true;
for (let i = 0; i < rules.length; i++) {
  const r = rules[i], exp = args.rules[i];
  const ok = r.fingerprint.toLowerCase() === exp.fingerprint.toLowerCase()
    && r.conditionsHash.toLowerCase() === exp.conditionsHash.toLowerCase()
    && r.passKey === exp.passKey && r.sourceKey === exp.sourceKey;
  if (!ok) rulesMatch = false;
  console.log(`onchain rule ${i} match=${ok} fp=${r.fingerprint} ch=${r.conditionsHash} passKey=${JSON.stringify(r.passKey)} sourceKey=${JSON.stringify(r.sourceKey)}`);
}

const verifierOnGate = await publicClient.readContract({ address: gateAddr, abi: gateAbi, functionName: "verifier" });
console.log(`gate.verifier=${verifierOnGate} matchesLite=${verifierOnGate.toLowerCase() === liteAddr.toLowerCase()} rulesMatch=${rulesMatch}`);

async function simulate(idx, att, accountAddr, label = "") {
  try {
    await publicClient.simulateContract({
      address: gateAddr, abi: gateAbi, functionName: "claim",
      args: [BigInt(chainId), idx, toAtt(att)], account: accountAddr,
    });
    console.log(`simulate rule ${idx}${label} PASS`);
    return true;
  } catch (e) {
    let reason = e.shortMessage || e.message || String(e);
    if (e.data) {
      try {
        const dec = decodeErrorResult({ abi: gateAbi, data: e.data });
        reason = dec.errorName + (dec.args?.length ? " " + dec.args.join(",") : "");
      } catch {}
    }
    reason = String(reason).replace(/0x[a-fA-F0-9]{64,}/g, "0x…");
    console.log(`simulate rule ${idx}${label} FAIL ${reason.split("\n").join(" | ")}`);
    return false;
  }
}

const atts = [0, 1, 2].map((i) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `att-rule-${i}.json`), "utf8")));
const user = atts[0].recipient;
console.log(`simulate as ${user.slice(0, 6)}…${user.slice(-4)}`);
let allPass = true;
for (let i = 0; i < 3; i++) allPass = (await simulate(i, atts[i], user)) && allPass;
await simulate(0, atts[0], "0x0000000000000000000000000000000000000b0b", " other-wallet-same-att");

const balAfter = await publicClient.getBalance({ address: account.address });
const out = {
  officialVerifierStale: "0xBc074EbE6D39A97Fb35726832300a950e2D94324",
  officialProofGateStillThere: "0x3d7DC07b39aaF4Fe148a7B2670db3BFD0CE12B6e",
  officialCampaignIdAbandoned: 4,
  officialPublishTx: "0x1d64e1098896e600964dc2fcde2da1afa441c648e3fdd74704b8f6b6bfb86cd3",
  liteVerifier: liteAddr,
  liteTx: liteHash,
  proofGate: gateAddr,
  proofGateTx: gateHash,
  chainCampaignId: chainId,
  createTx: createHash,
  createTxUrl: `https://testnet.bscscan.com/tx/${createHash}`,
  proofGateUrl: `https://testnet.bscscan.com/address/${gateAddr}`,
  simulationsPass: allPass,
  spentTbnb: formatEther(balBefore - balAfter),
  balanceAfter: formatEther(balAfter),
};
fs.writeFileSync(path.join(FIXTURES, "publish.json"), JSON.stringify(out, null, 2));
console.log("RESULT " + JSON.stringify(out, null, 2));
