import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { createChainReader, createChainWriter } from "./chain.js";
import { loadConfig } from "./config.js";
import { applyKnownCalibrations } from "./apply-calibration.js";
import { campaignCount, openDb, snapshotDatabase } from "./db.js";
import { createLivePrimus, createMockPrimus } from "./primus.js";

// monorepo root .env (gitignored); real env vars win
// .env first (non-secret config). .env.primus overrides so empty PRIMUS_* placeholders in .env cannot mask credentials.
const root = resolve(import.meta.dirname, "../..");
loadEnv({ path: resolve(root, ".env"), quiet: true });
loadEnv({ path: resolve(root, ".env.primus"), quiet: true, override: true });
loadEnv({ path: resolve(root, ".env.deployer"), quiet: true });
const config = loadConfig();
const db = openDb(config.SQLITE_PATH);
const nCampaigns = campaignCount(db);
if (nCampaigns === 0) {
  console.warn("[proofgate] database has 0 campaigns; startup never deletes rows — if this is unexpected, check server/data/backups/");
}
snapshotDatabase(db, config.SQLITE_PATH, "startup");
applyKnownCalibrations(db);
const primus = config.PROOFGATE_MODE === "live" ? await createLivePrimus(config) : createMockPrimus();
const host = config.HOST;
createApp({ db, primus, config, chain: createChainReader(config), chainWriter: createChainWriter(config) }).listen(config.PORT, host, () => {
  console.log(`ProofGate server on ${host}:${config.PORT} (mode=${config.PROOFGATE_MODE}, chain=${config.CHAIN_ID}, campaigns=${campaignCount(db)})`);
});
