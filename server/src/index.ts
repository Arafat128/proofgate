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
const db = openDb(config.DATABASE_URL || config.SQLITE_PATH);
await db.whenReady();
const nCampaigns = await campaignCount(db);
if (nCampaigns === 0) {
  console.warn("[proofgate] database has 0 campaigns; startup never deletes rows");
}
await snapshotDatabase(db, config.SQLITE_PATH, "startup");
await applyKnownCalibrations(db);
const primus = config.PROOFGATE_MODE === "live" ? await createLivePrimus(config) : createMockPrimus();
const host = config.HOST;
const server = createApp({ db, primus, config, chain: createChainReader(config), chainWriter: createChainWriter(config) }).listen(config.PORT, host, () => {
  console.log(`ProofGate server on ${host}:${config.PORT} (mode=${config.PROOFGATE_MODE}, chain=${config.CHAIN_ID}, store=${db.kind}, campaigns=${nCampaigns})`);
});
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, () => {
    server.close(() => void db.close().finally(() => process.exit(0)));
  });
}
