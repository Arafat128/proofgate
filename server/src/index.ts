import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { createChainReader } from "./chain.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { createLivePrimus, createMockPrimus } from "./primus.js";

// monorepo root .env (gitignored); real env vars win
for (const f of [".env", ".env.primus"]) loadEnv({ path: resolve(import.meta.dirname, "../..", f), quiet: true });
const config = loadConfig();
const db = openDb(config.SQLITE_PATH);
const primus = config.PROOFGATE_MODE === "live" ? await createLivePrimus(config) : createMockPrimus();
createApp({ db, primus, config, chain: createChainReader(config) }).listen(config.PORT, () => {
  console.log(`ProofGate server on :${config.PORT} (mode=${config.PROOFGATE_MODE}, chain=${config.CHAIN_ID})`);
});
