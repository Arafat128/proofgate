# Primus DevHub templates for ProofGate rules

Status as of 26 Nov 2026. "confirmed" = template ID supplied by the project owner from the DevHub marketplace for this
appId. Template IDs are public identifiers, not secrets. The registry in code is `server/src/templates.ts`
(served at `GET /api/templates`, shown in the dashboard).

| Rule | Template | ID | Status |
|---|---|---|---|
| Binance 30-day spot volume (value) | Binance Spot 30-Day Trade Volume | `ad7d29c8-d820-495a-8bf1-02b8f236a1ae` | confirmed |
| Binance 30-day spot volume > $100 | Binance Spot 30-Day Volume > 100 USD | `ad7d29c8-d820-495a-8bf1-02b8f236a1af` | confirmed |
| Binance KYC | Binance KYC Status | `9859330b-b94f-47a4-8f13-0ca56dabe273` | confirmed (also used by the official proof-of-kyc demo) |
| Binance account id (anti-Sybil) | Binance Account Ownership | `e790545d-eda1-4569-863f-2a6d280b5386` | confirmed |
| Binance spot PnL rate | Binance 30-Day Spot PnL Rate | `369e1db8-47c9-4dc6-85b5-037cd02d3383` | confirmed (field `spotPnlRate`, official cex-example) |
| OKX 30-day spot volume | OKX Spot 30-Day Volume | `ec4cabe8-1376-4ca6-946e-431e9d719d4b` | confirmed |
| OKX KYC | OKX KYC Status | `555d729f-074a-4030-a188-469cd5fd8115` | confirmed |
| OKX account id (anti-Sybil) | OKX Account Ownership | `0369b051-89e9-4742-aa0a-c06384f3cfbb` | confirmed |
| X account ownership | X Account Ownership | `2e3160ae-8b1e-45e3-8c59-426366278b9d` | confirmed |
| X account age / followers | — | — | **no template exists yet** — future custom template (capture with `primus-labs/skills` → `web-template-capture`) |
| (alt.) Binance userId + balances + history | 4-request template | `62df67c2-2ef7-45ca-bf67-72bdce5dc54b` | from official zktls-demo |

## What is still unknown (learned from the first real proof of each template)

The repos document data-item names only for `369e1db8…` (`spotPnlRate`) and `62df67c2…`
(`userId`, `tokenList`, `depositList`, `withdrawList`). For every other template the **data-item names**, whether
a threshold can be passed via `attConditions`, and what `data` looks like in condition mode must be read off one real
attestation. That is exactly what the Debug page / `POST /api/debug/inspect` and the *calibrate* step are for.

Every campaign needs at least one rule that reveals a stable account id (`sourceKey`) — the *Account Ownership*
templates are the intended anchors. Ideally reveal it as a SHA256 hash (`op: "SHA256"` in attConditions) so the raw
exchange user id never goes on-chain; ProofGate only stores `keccak(campaignId, fingerprint, value)`.

Caveat: a template visible in the marketplace may be private to its owner's project. If `sign`/`startAttestation`
reports an unknown/forbidden template, open the template in DevHub and add it to this project.
