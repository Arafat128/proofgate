import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = process.env.PG_FIXTURE_DIR ?? path.join(ROOT, "fixtures");
import { spawn } from "node:child_process";
import {
  createTestClient, http, publicActions, walletActions, decodeEventLog, decodeErrorResult,
  parseEther, concat, numberToHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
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

function collectErrorBits(err) {
  const bits = [];
  const seen = new Set();
  const walk = (e, depth = 0) => {
    if (!e || depth > 8 || seen.has(e)) return;
    if (typeof e === "object") seen.add(e);
    if (typeof e === "string") { bits.push(e); return; }
    if (typeof e !== "object") return;
    for (const k of ["errorName", "shortMessage", "reason", "data", "raw", "signature", "name", "message"]) {
      if (e[k] != null) bits.push(k + "=" + String(e[k]).slice(0, 200));
    }
    if (typeof e.walk === "function") {
      try { e.walk((inner) => walk(inner, depth + 1)); } catch {}
    }
    walk(e.cause, depth + 1);
  };
  walk(err);
  return bits.join(" | ");
}

function revertName(err, abi) {
  const bits = collectErrorBits(err);
  const tryDecode = (data) => {
    if (typeof data !== "string" || !data.startsWith("0x") || data.length < 10) return null;
    try { return decodeErrorResult({ abi, data }).errorName; } catch { return null; }
  };
  let name = tryDecode(err.data) || tryDecode(err.cause?.data) || tryDecode(err.cause?.cause?.data);
  if (!name) {
    const hex = bits.match(/0x[0-9a-fA-F]{8,}/g) || [];
    for (const h of hex) {
      name = tryDecode(h);
      if (name) break;
    }
  }
  if (name) return name;
  if (/WrongRecipient/.test(bits)) return "WrongRecipient";
  if (/SourceAlreadyClaimed/.test(bits)) return "SourceAlreadyClaimed";
  if (/TemplateNotAllowed/.test(bits)) return "TemplateNotAllowed";
  return bits.replace(/0x[a-fA-F0-9]{64,}/g, "0x…").slice(0, 240);
}

const GATE = "0xBA7ABaCf343F952b2BE2734605Cb208cdcC39693";
const LITE = "0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad";
const CHAIN_CAMPAIGN = 1n;
const DEPLOYER = "0x4242dCE2C17fb623a9F53dB67607FCDb66e62e29";
const ANVIL_PORT = 8546;
const ANVIL_URL = `http://127.0.0.1:${ANVIL_PORT}`;

const env = { ...loadEnv(path.join(ROOT, ".env")) };
if (!env.BSC_TESTNET_RPC) { console.error("missing RPC"); process.exit(1); }
for (const i of [0, 1, 2]) {
  if (!fs.existsSync(path.join(FIXTURES, `att-rule-${i}.json`))) {
    console.error("missing live attestation fixtures; skip");
    process.exit(2);
  }
}

const gateAbi = JSON.parse(fs.readFileSync(path.join(ROOT, "web/src/abi/ProofGate.json"), "utf8"));
const liteAbi = JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/out/PrimusZKTLSLite.sol/PrimusZKTLSLite.json"), "utf8")).abi;
const atts = [0, 1, 2].map((i) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `att-rule-${i}.json`), "utf8")));
const user = atts[0].recipient;

const anvilBin = process.env.ANVIL || "anvil";
const anvil = spawn(anvilBin, [
  "--fork-url", env.BSC_TESTNET_RPC,
  "--port", String(ANVIL_PORT),
  "--silent",
], { stdio: ["ignore", "pipe", "pipe"] });

let anvilErr = "";
anvil.stderr.on("data", (d) => { anvilErr += d.toString(); });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitAnvil() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(ANVIL_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      const j = await r.json();
      if (j.result) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("anvil did not start: " + anvilErr.slice(0, 400));
}

let failed = 0;
function check(name, ok, detail = "") {
  if (ok) console.log("PASS " + name + (detail ? " " + detail : ""));
  else { console.log("FAIL " + name + (detail ? " " + detail : "")); failed++; }
}

try {
  await waitAnvil();
  const client = createTestClient({
    chain: bscTestnet,
    mode: "anvil",
    transport: http(ANVIL_URL),
  }).extend(publicActions).extend(walletActions);

  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseEther("1") });
  await client.impersonateAccount({ address: DEPLOYER });
  await client.setBalance({ address: DEPLOYER, value: parseEther("1") });

  const receipts = [];
  for (let i = 0; i < 3; i++) {
    let hash;
    try {
      hash = await client.writeContract({
        address: GATE, abi: gateAbi, functionName: "claim",
        args: [CHAIN_CAMPAIGN, i, toAtt(atts[i])],
        account: user,
      });
    } catch (e) {
      check(`claim rule ${i} mined`, false, revertName(e, gateAbi));
      continue;
    }
    const rec = await client.waitForTransactionReceipt({ hash });
    receipts.push(rec);
    const evs = rec.logs.map((l) => { try { return decodeEventLog({ abi: gateAbi, data: l.data, topics: l.topics }); } catch { return null; } }).filter(Boolean);
    const proven = evs.find((e) => e.eventName === "RuleProven");
    const eligible = evs.find((e) => e.eventName === "Eligible");
    check(`claim rule ${i} mined`, rec.status === "success");
    check(`claim rule ${i} RuleProven`, !!proven && Number(proven.args.ruleIndex) === i && String(proven.args.wallet).toLowerCase() === user.toLowerCase());
    if (i < 2) check(`claim rule ${i} not yet Eligible`, !eligible);
    if (i === 2) check("Eligible event after last rule", !!eligible && String(eligible.args.wallet).toLowerCase() === user.toLowerCase());
  }

  const isEl = await client.readContract({ address: GATE, abi: gateAbi, functionName: "isEligible", args: [CHAIN_CAMPAIGN, user] });
  const mask = await client.readContract({ address: GATE, abi: gateAbi, functionName: "passedMask", args: [CHAIN_CAMPAIGN, user] });
  check("isEligible true", isEl === true);
  check("passedMask all three", mask === 7n, `mask=${mask}`);

  // Wrong recipient: second wallet + user's attestation
  const other = "0x0000000000000000000000000000000000000b0b";
  await client.impersonateAccount({ address: other });
  await client.setBalance({ address: other, value: parseEther("1") });
  try {
    await client.simulateContract({ address: GATE, abi: gateAbi, functionName: "claim", args: [CHAIN_CAMPAIGN, 0, toAtt(atts[0])], account: other });
    check("other wallet same att reverts", false, "did not revert");
  } catch (e) {
    check("other wallet same att WrongRecipient", revertName(e, gateAbi) === "WrongRecipient", revertName(e, gateAbi));
  }

  // Wrong handle: new campaign whose follow fingerprint is the primus_labs one, not Hertzflow.
  const args = JSON.parse(fs.readFileSync(path.join(FIXTURES, "onchain-args.json"), "utf8"));
  const wrongRules = args.rules.map((r, i) => i !== 1 ? r : {
    ...r,
    fingerprint: "0xdc02504e331b218f2759e40146529a9b9e3aa391ab35f838a3983c9984ee901b",
  });
  const createHash = await client.writeContract({
    address: GATE, abi: gateAbi, functionName: "createCampaign",
    args: ["proofgate:wrong-handle", 0n, 0n, 604800, wrongRules],
    account: DEPLOYER,
  });
  const createRec = await client.waitForTransactionReceipt({ hash: createHash });
  const created = createRec.logs.map((l) => { try { return decodeEventLog({ abi: gateAbi, data: l.data, topics: l.topics }); } catch { return null; } }).find((e) => e && e.eventName === "CampaignCreated");
  const wrongId = created.args.campaignId;
  try {
    await client.simulateContract({
      address: GATE, abi: gateAbi, functionName: "claim",
      args: [wrongId, 1, toAtt(atts[1])],
      account: user,
    });
    check("wrong-handle follow reverts", false, "did not revert");
  } catch (e) {
    check("wrong-handle follow TemplateNotAllowed", revertName(e, gateAbi) === "TemplateNotAllowed", revertName(e, gateAbi));
  }

  // SourceAlreadyClaimed: register a test attestor we control, sign a second X-account att for another wallet with the same revealed screen_name.
  const testersKey = generatePrivateKey();
  const testers = privateKeyToAccount(testersKey);
  await client.writeContract({
    address: LITE, abi: liteAbi, functionName: "setAttestor",
    args: [{ attestorAddr: testers.address, url: "https://example.invalid/attestor" }],
    account: DEPLOYER,
  });
  const bobAtt = structuredClone(toAtt(atts[0]));
  bobAtt.recipient = other;
  // Keep data (same X account / screen_name). Re-sign the official digest.
  const digest = await client.readContract({ address: LITE, abi: liteAbi, functionName: "encodeAttestation", args: [bobAtt] });
  const raw = await sign({ hash: digest, privateKey: testersKey });
  const v = typeof raw.v === "bigint" ? Number(raw.v) : raw.v;
  bobAtt.signatures = [concat([raw.r, raw.s, numberToHex(v, { size: 1 })])];
  // Confirm the lite verifier accepts this synthetic signature
  try {
    await client.readContract({ address: LITE, abi: liteAbi, functionName: "verifyAttestation", args: [bobAtt] });
    check("synthetic second-wallet att verifies on lite", true);
  } catch (e) {
    check("synthetic second-wallet att verifies on lite", false, revertName(e, liteAbi));
  }
  try {
    await client.simulateContract({
      address: GATE, abi: gateAbi, functionName: "claim",
      args: [CHAIN_CAMPAIGN, 0, bobAtt],
      account: other,
    });
    check("second wallet same X account reverts", false, "did not revert");
  } catch (e) {
    check("second wallet same X account SourceAlreadyClaimed", revertName(e, gateAbi) === "SourceAlreadyClaimed", revertName(e, gateAbi));
  }

  if (failed) {
    console.log(`fork tests failed: ${failed}`);
    process.exit(1);
  }
  console.log("fork tests all passed");
} finally {
  anvil.kill("SIGTERM");
}
