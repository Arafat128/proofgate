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

## 2. Deploy contract (BSC testnet)

**Current (29 Nov 2026).** SDK 0.3.15 signs with attestor `0x5Ed3176045F68617B0958a61ac1868875C98C14d`. The official Primus verifier proxy on BSC testnet (`0xBc074EbE6D39A97Fb35726832300a950e2D94324`) still only lists the pre-0.3.15 attestor, so `verifyAttestation` reverts with `Invalid signature` even though the JS SDK accepts the same proof.

Live claims therefore use:
- Verifier (PrimusZKTLSLite, production attestor): `0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad`
  — deploy tx https://testnet.bscscan.com/tx/0x72163c35c862e894a9a72efcf98ad428362b9daf50647cb706ee32ed44f9a1d7
- ProofGate: `0xBA7ABaCf343F952b2BE2734605Cb208cdcC39693`
  — deploy tx https://testnet.bscscan.com/tx/0xd31e71c6c4b1ecdea74fde08bcde053c4c6be8bf3a37022b8360e6e2b58b2763

Set `PRIMUS_VERIFIER_ADDRESS` and `PROOFGATE_CONTRACT_ADDRESS` (and `NEXT_PUBLIC_PROOFGATE_ADDRESS`) to those addresses. The first campaign on this contract is the organizer’s Test list (`71f77c5f-4256-4149-b4c9-fea0df830370`, chain id 1): https://testnet.bscscan.com/tx/0x45ff5d08808a8838d437d8478a7ec5e0356c20b7d28a6a559c7c205e964f4cde

**Previous contract (28 Nov 2026), now superseded for new proofs:** `0x3d7DC07b39aaF4Fe148a7B2670db3BFD0CE12B6e`
(https://testnet.bscscan.com/address/0x3d7DC07b39aaF4Fe148a7B2670db3BFD0CE12B6e). Sourcify exact match. This build added `setCampaignWindow`. Deploy tx: https://testnet.bscscan.com/tx/0x2b627ad1044ec72ee878efcb8c4374f7a84712c991ee33c5500ac565609eadc7

Campaigns originally published there (maxAge 30 days) need to be re-published on the new contract before “Save my spot” will succeed with current SDK proofs:
- chain id 1 = Binance (`a0fa0cd4-9a53-4082-895d-99f0f0b2fb21`) — https://testnet.bscscan.com/tx/0x53df565db451010abc67e617dee0dd1e5f687ba5dce5877f968c1d8bd6c277ed
- chain id 2 = X (`8036c3c9-47b1-4dc3-bf3b-80204ecf5c30`) — https://testnet.bscscan.com/tx/0x708517bd6be92b63161ab2242d0645bb6854b2c40c901e6a026201f27de8a439
- chain id 3 = First Binance proof (`2b75ed7a-1b03-46d2-9f28-51ae0845b6a9`) — https://testnet.bscscan.com/tx/0x43ccfc0e579af1069f9fb570b4395ceb97c964ce2941d93957bb2bb526d79e4a
- chain id 4 = a Follow demo published on this old contract on 29 Nov 2026 (cannot verify SDK 0.3.15 signatures)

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
For projects → **Results** (`/projects/c/:id/results`) for a per-campaign breakdown (proofs, failures, Sybil log, redacted proof details) and **Verify it yourself** (on-chain `isEligible` in the browser, plus `scripts/verify-campaign.mjs` which rebuilds the allowlist from `Eligible` events). Export CSV / JSON / Merkle proofs of saved-on-chain wallets (OpenZeppelin StandardMerkleTree over `["address"]` leaves) from that page, or the existing allowlist export.

ProofGate does not store raw account IDs, volumes, or KYC values for organizers. The anti-Sybil key is a hash of the source account. Duplicate-account attempts are logged when the server rejects them, or when a claim transaction reverts (the contract itself cannot emit on a revert). This only applies to campaigns with an account-ownership rule.

## Getting tBNB
Gas is tiny (a claim ≈ 0.55M gas; deploy ≈ 2.5M gas; BSC testnet gas price ≈ 0.1 gwei), so ~0.1 tBNB covers everything.
* Official faucet: https://www.bnbchain.org/en/testnet-faucet (once per 24h; may require a small mainnet balance)
* Official Telegram bot `@bnbchain_official_bot` or Discord ticket (up to 0.3 tBNB/day)
* Third party: faucet.quicknode.com/binance-smart-chain/bnb-testnet, faucet.chainstack.com/bnb-testnet-faucet

Use a **throwaway** deployer key for testnet. Claimers can use any wallet (MetaMask) on BSC testnet (chain 97).


## Before you make it public

Do this yourself — the repo is not published or redeployed from these checks.

1. **Admin auth.** Set `ADMIN_AUTH=token` and a long random `ADMIN_TOKEN`. Do not leave `ADMIN_AUTH=local` behind a reverse proxy: Express would see `127.0.0.1` and, in local mode, allow campaign create/delete with no key. Proxied requests now require a token even in local mode, but token mode is still the right public setting.
2. **Bind address.** Keep `HOST=127.0.0.1` and terminate TLS on a reverse proxy, or bind a public address only with token auth in place.
3. **CORS.** Set `CORS_ORIGIN` to your real frontend origin (https, no trailing wildcard). A bare `*` is ignored.
4. **RPC.** Use a public BSC RPC in `BSC_TESTNET_RPC` / `NEXT_PUBLIC_BSC_TESTNET_RPC`. The API redacts `user:pass` and key-like query params before sending `rpcUrl` to the browser, but path-style API keys would still leak — don't put them there.
5. **Secrets.** `PRIMUS_APP_SECRET`, `ADMIN_TOKEN`, and `DEPLOYER_PRIVATE_KEY` stay in gitignored env files. Never prefix them with `NEXT_PUBLIC_`. Rotate anything that has been pasted into a ticket or log.
6. **Database.** Startup does not delete rows. Deleting a campaign from the dashboard does. Snapshots are written to `server/data/backups/` on startup (when campaigns exist) and before a delete. Copy that folder off the machine as well.
7. **Frontend URLs.** Set `NEXT_PUBLIC_API_URL` to the public API origin, rebuild the web app, and put the new `Content-Security-Policy` `connect-src` in mind if the API is not on localhost.
8. **Do not** reuse the testnet ProofGate (`0xBA7ABaCf…`) or the lite verifier on mainnet without a new review and deploy.

## Public free deploy (Vercel + Cloudflare quick tunnel)

The website is on Vercel (Hobby). The API stays on this PC at `127.0.0.1:8787` and is reached through a Cloudflare quick tunnel (`*.trycloudflare.com`). That tunnel URL changes whenever `cloudflared` restarts.

### Auto-start on this PC

A Windows scheduled task named `ProofGatePublic` (current-user logon) runs `C:\Users\User\proofgate\scripts\windows\ensure-public.ps1`, which starts the API if needed and then the tunnel.

Manual commands:

- Start: `powershell -ExecutionPolicy Bypass -File C:\Users\User\proofgate\scripts\windows\ensure-public.ps1`
- Stop API/web: `C:\Users\User\proofgate\stop-proofgate.ps1`
- Stop tunnel: `C:\Users\User\proofgate\scripts\windows\stop-tunnel.ps1`

The current tunnel URL is written to `C:\Users\User\proofgate\logs\tunnel-url.txt` (this is a public hostname, not a secret). The owner key stays only in `C:\Users\User\proofgate\.env` as `ADMIN_TOKEN` (`ADMIN_AUTH=token`). Never commit or paste that value into chat.

### If the tunnel URL changes

1. Read the new URL from `C:\Users\User\proofgate\logs\tunnel-url.txt`.
2. In the Vercel project, set `NEXT_PUBLIC_API_URL` to that URL (no trailing slash) for Production (and Preview if you use it).
3. Redeploy the web app so the browser bundle picks up the new API origin.
4. You do not need to change `CORS_ORIGIN` — that stays the stable Vercel site origin.
5. CSP already allows `https:` / `wss:` connections, so a new `trycloudflare.com` host is allowed without a code change.

A named Cloudflare tunnel (stable hostname) needs a Cloudflare account login; this setup uses a quick tunnel so it can run without that login.
