# Primus DevHub templates for ProofGate rules

Status as of 29 Nov 2026. "confirmed" = template ID supplied by the project owner from the DevHub marketplace for this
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
| Follow a custom X account | — | — | **no marketplace template yet** — create in DevHub (see [X follow template](#x-follow-template) below), then add the UUID to ProofGate |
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

People can ask for a new check at `/request`, or submit a template they already created in DevHub.

### Make one for me

People describe the check they need at `/request` (choose **Make one for me**). You review those in **For projects → Template requests**.

A Primus template still has to be created in [DevHub](https://dev.primuslabs.xyz) first. ProofGate can only *use* a template ID — it cannot invent the zkTLS capture.

1. Open the request (what to prove, the website, and the example condition).
2. In DevHub, create a DApp template for that site/API and capture the data item you need. Confirm the template is available to this appId.
3. Copy the template ID (a UUID).
4. In the request, paste the ID, optionally adjust the title shown to organizers, add a short public note, and mark the request **Done**. The template then appears in the campaign create form.
5. Or use **Add template** on the Template requests tab if you already have an ID and don’t need to attach it to a request.

Until you have a real attestation, calibrate the new rule the usual way (claim once, then Debug / known calibrations). Pair checks that don’t reveal a stable account id with an account-ownership rule for anti-Sybil.

If a request can’t be built (the site has no useful authenticated API, or DevHub can’t capture it), mark it **Declined** and leave a short public note so the requester knows why.

### I have a Primus template

If someone already built the zkTLS template, they choose **I have a Primus template** and send the template ID, the data-source URL and method, the fields and conditions, test/login steps, and (optionally) a sample attestation. The server checks the UUID format, may warn about an unfamiliar URL host, and — if a sample was included — parses it, compares URL/method/fields, redacts personal-looking values, and computes the same template fingerprint the contract uses (`keccak` of url, method, and resolves).

The submission stays in **Pending review**. It is never added to the create form, and never used by a campaign, until you **Approve** it. On the request detail page you can:

1. **Test it** — opens a hidden test campaign (not listed on Explore) so you can run one real proof with the extension, then inspect the result on `/debug`. In live mode, start or publish that test campaign first if a real proof needs the network.
2. **Approve** — adds it to the template registry / create picker as a **Community template**, credited to the submitter (their X handle, or “a community member”).
3. **Request changes** — with a public note the submitter can see.
4. **Decline**.

Use the **Submitted templates** filter in the inbox to find these.


## X follow template

Campaign type: **Follow @&lt;handle&gt; on X**. Organizers type any handle; participants open that profile while logged in and prove with zkTLS that they follow it.

### Feasibility (29 Nov 2026)

There is **no confirmed DevHub marketplace template ID** for “I follow @handle” in the ProofGate catalog, official primus-labs docs, or the templates we already use (`x_account` is only `GET https://api.x.com/1.1/account/settings.json` → `screen_name`).

The official Primus red-packet / fund-js-sdk flow *does* implement this check, and that is the pattern to copy:

1. **Request 1 (target profile, while logged in):** GraphQL `UserByScreenName`, typically
   `GET https://x.com/i/api/graphql/<queryId>/UserByScreenName?variables={"screen_name":"<handle>"}&features=…`
   (host may also be `api.x.com`).
   - `$.data.user.result.relationship_perspectives.following` — must be `true` (the older `legacy.following` field is a fallback if that is what the capture shows).
   - `$.data.user.result.core.screen_name` — the **target** handle (binds the proof to @A, not @B).
   - Optional: `$.data.user.result.rest_id`.
2. **Request 2 (the participant’s own account):** the same settings endpoint as X Account Ownership,
   `GET https://api.x.com/1.1/account/settings.json?…`
   - `$.screen_name` — reveal as `REVEAL_STRING` for anti-Sybil (`sourceKey=screen_name`, hashed; never stored raw).

`attConditions` ProofGate will set per campaign (do not bake a single handle into the template conditions):

```json
[
  [
    { "op": "STREQ", "field": "$.data.user.result.relationship_perspectives.following", "value": "true" },
    { "op": "STREQ", "field": "$.data.user.result.core.screen_name", "value": "<handle>" }
  ],
  [
    { "op": "REVEAL_STRING", "field": "$.screen_name", "reveal_id": "screen_name" }
  ]
]
```

`additionParams` include `launch_page: "https://x.com/<handle>"` so the extension opens the right profile.

The ProofGate JS SDK (`generateRequestParams(templateId, address)`) **requires a DevHub template ID**. The core SDK can describe a custom request without a template, but that is a backend/agent path, not the browser-extension claim flow used here. So a new DevHub template is required before live proofs work. Do not fake a live-mode proof with mock data.

### Binding so a proof for @A cannot be used for @B

- The attested request URL usually includes `variables.screen_name`. The contract fingerprint is `keccak(url, method, resolve paths)`, so two handles produce two fingerprints once the rule is calibrated.
- ProofGate also always checks, even before calibration: the URL is a follow-status request (`UserByScreenName` or `friendships/show`), `following` is STREQ `true`, and the target `core.screen_name` in `attConditions` matches the campaign handle (case-insensitive). If the URL has a handle (typical GraphQL URL), it must match too.
- After the first real attestation, calibrate the campaign rule as usual so the on-chain fingerprint and conditions hash are pinned (both include the handle).

### What to do in DevHub (Lab Master account)

Only the project owner can create this template in the [Primus DevHub](https://dev.primuslabs.xyz) UI.

1. Sign in to the **Lab Master** DevHub account and open the ProofGate project (the same appId the live server uses).
2. **Create a new Data Verification Template** (DApp / browser template). Name it something like `X Follow Account`.
3. Start a capture while **logged into X**. Navigate to a real profile, e.g. `https://x.com/primus_labs` (any public account is fine for capture).
4. In the network list, select the authenticated GraphQL request whose path ends in **`UserByScreenName`**.
   - Method: **GET**.
   - URL: keep the operation name / path suffix `UserByScreenName`. **Do not treat the GraphQL query-id hash** (`/graphql/<id>/UserByScreenName`) as stable — X rotates it. If the UI lets you match on path suffix, operation name, or a parameterized `variables` query, use that. If it only stores an exact URL, you will need to recapture when X changes the query id.
   - The `variables.screen_name` (or the whole `variables` query parameter) **must be a parameter**, not a hard-coded handle. Otherwise every proof would be locked to the account you happened to open during capture, and organizers could not pick an arbitrary handle.
   - If DevHub offers “open a launch page” / start URL, that is what ProofGate sets to `https://x.com/<handle>`.
5. Add JSON paths (data items) on that request:
   - `relationship_perspectives.following` → `$.data.user.result.relationship_perspectives.following` (boolean / string `"true"`).
   - `core.screen_name` (or `screen_name` on the **user result**, not the viewer) → `$.data.user.result.core.screen_name`.
   - Optional: `rest_id` → `$.data.user.result.rest_id`.
6. Add a **second request** in the same template: open your own X settings or stay logged in and capture
   `GET https://api.x.com/1.1/account/settings.json` (query flags can match the existing X Account Ownership template).
   - Data item: `screen_name` → `$.screen_name`.
7. Leave campaign-specific conditions **unset** in the template defaults if possible (ProofGate sends them at sign time). If the UI requires a sample condition, use `STREQ` following `true` and a placeholder handle, then confirm a real attestation’s `attConditions` string on `/debug`.
8. Save the template and **add it to this project / appId**. If the marketplace listing is private to the owner, that is enough as long as this appId can use it.
9. Copy the template UUID.
10. In ProofGate, **For projects → Template requests → Add template**:
    - Template ID: the UUID
    - Kind: `x_follow`
    - Title: `Follow an X account`
    - Source key: `screen_name`
    Alternatively set `X_FOLLOW_TEMPLATE_ID=<uuid>` in the server `.env` (this value is a public id, not a secret) and restart. Do not commit `.env`.
11. Create a test campaign with a handle you follow, run **one real proof** on the claim page, inspect it on `/debug`, then **calibrate** that campaign rule. Only then publish on-chain. Live mode must use a real attestor signature.

An alternate capture, if `UserByScreenName` is missing, is `GET https://api.x.com/1.1/friendships/show.json` with `target_screen_name`. Prefer `UserByScreenName` — that is what the official Primus follow flow uses. ProofGate will accept either URL shape as long as the handle binding checks pass.

### Limits (be honest with organizers)

- **X can change this API** (GraphQL query id, feature flags, JSON paths, or the follow field name). When proofs start failing, recapture in DevHub and update the template; you may need to recalibrate campaigns.
- **A follow can be undone after the proof.** This is a snapshot. The create form, claim page, and results page all say so. Organizers who need a later check should run a short second campaign or ask people to prove again before rewards. There is no automatic end-of-campaign re-follow in this version.
- **Rate limits / login.** Participants must be logged into X in the same browser. X may rate-limit profile GraphQL; ask them to retry if the extension cannot see the request.
- Until the DevHub template is registered, organizers can still create a Follow campaign, but **live proofs will not run** (`pending-x-follow` is not a real template id).
