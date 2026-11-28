# ProofGate

Proof-based airdrop / allowlist eligibility on **Primus zkTLS** + **BNB Smart Chain testnet**.

A project creates a *campaign* made of *rules* ("Binance 30-day PnL > 10%", "owns an X account", "KYC passed"…).
Users prove each rule from their **own logged-in browser session** with the Primus extension — only a pass/fail
result and a stable (ideally hashed) account id are revealed, never balances or credentials. Proofs are
checked on-chain; wallets that satisfy every rule are recorded in an on-chain allowlist you can export as
CSV or a Merkle root for your airdrop contract.

> Status: **v0.1 scaffold, testnet only, nothing deployed.** Needs a Primus DevHub appId/secret and real
> template IDs before the live flow works — see [docs/templates.md](docs/templates.md) and [docs/runbook.md](docs/runbook.md).

```
proofgate/
├─ contracts/   Foundry. ProofGate.sol wraps IPrimusZKTLS (BSC testnet 0xBc07…4324)
├─ server/      Node + TypeScript API. Holds PRIMUS_APP_SECRET, signs requests, verifies, stores, exports
└─ web/         Next.js + wagmi. Join/explore, My campaigns, and For projects
```

## How a claim works

1. Wallet connects on the claim page (wagmi, BSC testnet).
2. `POST /api/campaigns/:id/rules/:idx/request` — the **server** builds the Primus request (template id,
   conditions, recipient = the wallet) and signs it with the app secret (`PrimusZKTLS.sign`).
   The browser never sees the secret and cannot choose the template.
3. Browser runs `primusZKTLS.startAttestation(signedRequest)` (Primus extension, `@primuslabs/zktls-js-sdk`).
4. `POST …/submit` — the server pre-flights everything the contract will check (attestor signature,
   recipient, freshness, request fingerprint, conditions, source-id uniqueness) and tells the user why if it fails.
5. The wallet sends `ProofGate.claim(campaignId, ruleIndex, attestation)`. The contract calls
   `IPrimusZKTLS.verifyAttestation` and enforces the same checks. When all rules are proven the wallet is `Eligible`.
6. Project exports `GET /api/campaigns/:id/export.csv` / `export.json` (Merkle root).

### On-chain checks (`ProofGate.claim`)

| check | why |
|---|---|
| `verifier.verifyAttestation` | attestor signature valid (Primus contract) |
| `att.recipient == msg.sender` | proof was requested for this wallet; can't be replayed by another |
| timestamp within `maxAge`, not in the future | freshness (Primus timestamps are unix **ms**; seconds also accepted) |
| request **fingerprint** = keccak(url, method, response resolves) | template allowlist. A Primus attestation carries no template id, so the request shape is the identity |
| optional `keccak(attConditions)` | pins the exact threshold (e.g. `> 0.1`) so a user can't prove a weaker one |
| optional `data[passKey] == expected` | e.g. `"true"` for condition-mode proofs |
| `data[sourceKey]` → **anti-Sybil** | one source account (Binance userId / X id) ⇄ one wallet per rule, both directions |

## Quick start (no keys needed: mock mode)

```bash
npm install
cp .env.example .env            # set PROOFGATE_MODE=mock for keyless local dev
npm test                        # server (vitest) + contracts (forge)
npm run dev:server              # :8787
npm run dev:web                 # :3000
```

Live mode needs `PRIMUS_APP_ID`, `PRIMUS_APP_SECRET` from https://dev.primuslabs.xyz/myDevelopment/myProjects
(see runbook). **Never commit `.env`; never put the secret in `NEXT_PUBLIC_*`.**

Requires Node ≥ 22.13 (uses built-in `node:sqlite`) and [Foundry](https://getfoundry.sh).

## Honest limitations

* A rule only works if a DevHub **template** exists for the data you want. IDs found in official repos are
  listed in [docs/templates.md](docs/templates.md); Binance 30-day *volume* and X *age/followers* have none.
* Rule fingerprints/conditions hashes must be **calibrated from one real attestation** (Debug panel) before
  a campaign goes on-chain — the exact serialization the attestor returns isn't documented.
* 100 free proofs per appId.
* Primus verification covers the attestor signature only; all business rules live in `ProofGate`/server.
