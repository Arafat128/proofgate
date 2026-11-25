# Runbook: from keys to first on-chain claim

## 0. Prereqs
* Node ≥ 22.13, Foundry, Chrome with the **Primus extension** ≥ 0.3.31
  (https://chromewebstore.google.com/detail/primus/oeiomhmbaapihbilkfkhmlajkeegnjhe)
* DevHub project of type **DApp** using `@primuslabs/zktls-js-sdk`; put `PRIMUS_APP_ID` / `PRIMUS_APP_SECRET`
  in the gitignored root `.env` (or `.env.primus`). The server loads both. Never commit, never log.
* Free tier: 100 proofs per appId. Don't loop attestations.
* A **funded BSC testnet wallet** (see below) for the deployer / campaign creator and for each claimer.

## 1. Local, no chain (steps 1 and 3)
```bash
npm install
cp .env.example .env     # set ADMIN_TOKEN; PROOFGATE_MODE=live (or mock)
npm run smoke:sign -w server   # live signing check — signs only, consumes no proofs
npm run dev:server & npm run dev:web
```
1. Dashboard → paste admin token → create a campaign (e.g. Binance Account Ownership + Binance 30-Day Volume > 100 USD).
2. Claim page → connect wallet → **Prove with Primus**. *Here the Primus extension opens the exchange login — a human
   must log in to Binance/OKX/X.* The attestation is logged in the browser console and checked by `/submit`.
3. Copy the attestation JSON → **Debug** page → Inspect → pick `sourceKey` (account id field) and `passKey`/value →
   **Calibrate** each rule. (Calibration pins fingerprint + conditions hash for the contract.)

## 2. Deploy contract (NOT done yet)
```bash
cd contracts
forge test -vv
forge test --match-contract ProofGateFork --fork-url $BSC_TESTNET_RPC   # real verifier checks
forge script script/Deploy.s.sol --rpc-url $BSC_TESTNET_RPC --private-key $DEPLOYER_PRIVATE_KEY --broadcast
./export-abi.sh
```
Set `PROOFGATE_CONTRACT_ADDRESS` (server) and restart. Dashboard → **Publish on-chain** (creator wallet calls
`createCampaign`; the id is auto-linked).

## 3. Claim and export
Claim page → **Claim on-chain** per rule → `Eligible` event once all rules are proven →
Dashboard → Export CSV / Merkle JSON (reads the on-chain allowlist when the contract is configured).

## Getting tBNB
Gas is tiny (a claim ≈ 0.55M gas; deploy ≈ 2.5M gas; BSC testnet gas price ≈ 0.1 gwei), so ~0.1 tBNB covers everything.
* Official faucet: https://www.bnbchain.org/en/testnet-faucet (once per 24h; may require a small mainnet balance)
* Official Telegram bot `@bnbchain_official_bot` or Discord ticket (up to 0.3 tBNB/day)
* Third party: faucet.quicknode.com/binance-smart-chain/bnb-testnet, faucet.chainstack.com/bnb-testnet-faucet

Use a **throwaway** deployer key for testnet. Claimers can use any wallet (MetaMask) on BSC testnet (chain 97).
