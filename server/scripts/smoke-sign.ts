/**
 * Local smoke test of the LIVE signing path. Uses the real appId/appSecret from the gitignored root
 * .env / .env.primus, but never calls startAttestation → consumes NO proofs and prints NO secrets.
 *   npm run smoke:sign -w server
 */
import { config as loadEnv } from "dotenv";
import { ethers } from "ethers";
import { resolve } from "node:path";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { createLivePrimus } from "../src/primus.js";

const root = resolve(import.meta.dirname, "../..");
loadEnv({ path: resolve(root, ".env"), quiet: true });
loadEnv({ path: resolve(root, ".env.primus"), quiet: true, override: true });
const config = loadConfig({ ...process.env, PROOFGATE_MODE: "live", ADMIN_TOKEN: process.env.ADMIN_TOKEN ?? "smoke-admin-token-not-for-prod" } as NodeJS.ProcessEnv);
const primus = await createLivePrimus(config);
const db = openDb(":memory:");
const app = createApp({ db, primus, config });
const auth = { Authorization: `Bearer ${config.adminToken}` };
const wallet = ethers.Wallet.createRandom(); // throwaway claimer

const created = await request(app).post("/api/campaigns").set(auth).send({
  name: "smoke",
  rules: [{ kind: "binance_volume", label: "Binance 30d volume > 100 USD", templateId: "ad7d29c8-d820-495a-8bf1-02b8f236a1af" }],
});
const id = created.body.id as string;
const r = await request(app).post(`/api/campaigns/${id}/rules/0/request`).send({ address: wallet.address });

const signed = JSON.parse(r.body.signedRequest);
const requestStr = JSON.stringify(signed.attRequest);
const recovered = ethers.utils.verifyMessage(ethers.utils.keccak256(new TextEncoder().encode(requestStr)), signed.appSignature);
const appKeyAddress = new ethers.Wallet(config.PRIMUS_APP_SECRET!).address;
const cfg = await request(app).get("/api/config");

const report = {
  campaignCreated: created.status === 201,
  signEndpointStatus: r.status,
  appIdInRequestMatchesEnv: signed.attRequest.appId === config.PRIMUS_APP_ID,
  templateIdInRequest: signed.attRequest.attTemplateID,
  recipientIsClaimer: signed.attRequest.userAddress === wallet.address,
  signatureRecoversToAppKey: recovered === appKeyAddress,
  publicConfigLeaksSecret: JSON.stringify(cfg.body).includes(config.PRIMUS_APP_SECRET!),
  signResponseLeaksSecret: JSON.stringify(r.body).includes(config.PRIMUS_APP_SECRET!),
  startAttestationCalled: false, // signing only; no proof generated or consumed
};
console.log(JSON.stringify(report, null, 2));
process.exit(Object.entries(report).every(([k, v]) => (k.endsWith("Leaks" + "Secret") ? v === false : k === "signEndpointStatus" ? v === 200 : k === "templateIdInRequest" || k === "startAttestationCalled" ? true : v === true)) ? 0 : 1);
