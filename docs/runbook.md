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

## 2. Deploy contract (BSC testnet, 27 Nov 2026)
ProofGate is at `0xc225d90520B3B7a73367729185Df373b07243741`
(https://testnet.bscscan.com/address/0xc225d90520B3B7a73367729185Df373b07243741). Verified on Sourcify.

Published lists (maxAge 30 days):
- chain id 1 = Binance (`a0fa0cd4-9a53-4082-895d-99f0f0b2fb21`)
- chain id 2 = X (`8036c3c9-47b1-4dc3-bf3b-80204ecf5c30`)
- chain id 3 = First Binance proof (`2b75ed7a-1b03-46d2-9f28-51ae0845b6a9`)

```bash
# Deploy (DEPLOYER_PRIVATE_KEY from env, never pass it on the CLI):
cd contracts
forge script script/Deploy.s.sol --rpc-url $BSC_TESTNET_RPC --broadcast
forge script script/PublishCampaigns.s.sol --rpc-url $BSC_TESTNET_RPC --broadcast
```
Set `PROOFGATE_CONTRACT_ADDRESS` (server) and restart. Linking on-chain ids is done via
`POST /api/campaigns/:id/link`.

## 3. Claim and export
Claim page → **Claim on-chain** per rule → `Eligible` event once all rules are proven →
Dashboard → Export CSV / Merkle JSON (reads the on-chain allowlist when the contract is configured).

## Getting tBNB
Gas is tiny (a claim ≈ 0.55M gas; deploy ≈ 2.5M gas; BSC testnet gas price ≈ 0.1 gwei), so ~0.1 tBNB covers everything.
* Official faucet: https://www.bnbchain.org/en/testnet-faucet (once per 24h; may require a small mainnet balance)
* Official Telegram bot `@bnbchain_official_bot` or Discord ticket (up to 0.3 tBNB/day)
* Third party: faucet.quicknode.com/binance-smart-chain/bnb-testnet, faucet.chainstack.com/bnb-testnet-faucet

Use a **throwaway** deployer key for testnet. Claimers can use any wallet (MetaMask) on BSC testnet (chain 97).
