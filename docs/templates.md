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

## Learned from real proofs (27 Nov 2026)

- **Binance Account Ownership** (`e790545d…b5386`): data item `userId` (path `$.data.userId`) from
  `GET https://www.binance.com/bapi/accounts/v1/private/account/get-user-base-info`. Use `userId` as `sourceKey`.
  `passKey=userId` is an existence check only — never pin a personal id as `passValue`. Fingerprint and
  `attConditions` hash are in `server/src/known-calibrations.ts`.
- **X Account Ownership** (`2e3160ae…278b9d`): data item `screen_name` (path `$.screen_name`) from
  `GET https://api.x.com/1.1/account/settings.json` (template query flags included). Use `screen_name` as `sourceKey`.
  Same existence-only pass check. Hashes are pinned in `known-calibrations.ts`.

- **Binance Spot 30-Day Volume > 100 USD** (`ad7d29c8…a1af`): data item `spotVolume30d` (path
  `$.data.traderProgram.spotTrader.spotVolume30d`) from
  `GET https://www.binance.com/bapi/accounts/v1/private/vip/vip-portal/vip-fee/vip-programs-and-fees`.
  The attestation uses `REVEAL_STRING` of the volume number rather than a boolean threshold.
  `passKey=spotVolume30d` is an existence check only — never pin a volume as `passValue`. Not used as
  `sourceKey`; pair with Binance account ownership. Hashes are in `known-calibrations.ts`.

## What is still unknown

The repos also document `369e1db8…` (`spotPnlRate`) and `62df67c2…`
(`userId`, `tokenList`, `depositList`, `withdrawList`). For volume, KYC, OKX, and other templates the
**data-item names** must still be read off a real attestation (Debug page / `POST /api/debug/inspect` / calibrate).

Every campaign needs at least one rule that reveals a stable account id (`sourceKey`) — the *Account Ownership*
templates are the intended anchors. Ideally reveal it as a SHA256 hash (`op: "SHA256"` in attConditions) so the raw
exchange user id never goes on-chain; ProofGate only stores `keccak(campaignId, fingerprint, value)`.

Caveat: a template visible in the marketplace may be private to its owner's project. If `sign`/`startAttestation`
reports an unknown/forbidden template, open the template in DevHub and add it to this project.

## Adding a requested template

People can ask for a new check at `/request`. You review those in **For projects → Template requests**.

A Primus template still has to be created in [DevHub](https://dev.primuslabs.xyz) first. ProofGate can only *use* a template ID — it cannot invent the zkTLS capture.

1. Open the request (what to prove, the website, and the example condition).
2. In DevHub, create a DApp template for that site/API and capture the data item you need. Confirm the template is available to this appId.
3. Copy the template ID (a UUID).
4. In the request, paste the ID, optionally adjust the title shown to organizers, add a short public note, and mark the request **Done**. The template then appears in the campaign create form.
5. Or use **Add template** on the Template requests tab if you already have an ID and don’t need to attach it to a request.

Until you have a real attestation, calibrate the new rule the usual way (claim once, then Debug / known calibrations). Pair checks that don’t reveal a stable account id with an account-ownership rule for anti-Sybil.

If a request can’t be built (the site has no useful authenticated API, or DevHub can’t capture it), mark it **Declined** and leave a short public note so the requester knows why.
