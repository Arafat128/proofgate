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
| Follow a custom X account | X Follow Account | `a3e54876-7876-4ec5-a733-8f3594d6f582` | available (Lab Master, private to this appId; single-request UserByScreenName) |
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

Campaign type: **Follow @handle on X**. Organizers type any handle; participants open that profile while logged in and prove with zkTLS that they follow it.

### Registered template (29 Nov 2026)

Created under the Lab Master DevHub account, **Private**, status **Available**. A Try attestation succeeded.

| | |
|---|---|
| ID | `a3e54876-7876-4ec5-a733-8f3594d6f582` (public identifier, not a secret) |
| Name | X Follow Account |
| Data source | X |
| Requests | **One** (DevHub allows one request per template) |
| Method / URL | `GET https://x.com/i/api/graphql/AMIBMjtxEEATh4z8V9GtRg/UserByScreenName\?.*` |
| Dynamic request | Yes — the query string, including `variables.screen_name`, is wildcarded |
| Data items | `following` = `$.data.user.result.relationship_perspectives.following`; `screen_name` = `$.data.user.result.core.screen_name` (**target** account); `rest_id` = `$.data.user.result.rest_id` (**target**) |

There is **no second request**. The participant’s own `screen_name` is not in this template, so a Follow rule **must not** be used as `sourceKey`. ProofGate automatically adds the existing **X Account Ownership** rule (`2e3160ae-8b1e-45e3-8c59-426366278b9d`, `sourceKey=screen_name`) to every Follow campaign. Both rules must pass for the same wallet: one X account = one wallet.

A campaign can include up to **5** Follow rules, each with its own handle. Handles are compared without the `@` and ignoring case, so the same account cannot be listed twice. Each Follow rule is completed once on the join page before publishing; the proof request includes the handle, so every rule gets its own fingerprint on the network, and a proof for one account cannot satisfy another rule. A campaign can have at most 16 rules in total, counting the automatic X Account Ownership rule.

The built-in catalog status is `available`. The default `X_FOLLOW_TEMPLATE_ID` in code and `.env.example` is this UUID.

### Conditions and launch page

The JS SDK supports `setAttConditions` on the signed request. In a live Try / claim (29 Nov 2026) the attestor did **not** apply campaign STREQ conditions. It revealed the template’s data items instead:

```json
[
  { "op": "REVEAL_STRING", "field": "$.data.user.result.relationship_perspectives.following", "reveal_id": "following" },
  { "op": "REVEAL_STRING", "field": "$.data.user.result.rest_id", "reveal_id": "rest_id" },
  { "op": "REVEAL_STRING", "field": "$.data.user.result.core.screen_name", "reveal_id": "screen_name" }
]
```

ProofGate now expects that certificate shape. `data.following` must be `"true"` and `data.screen_name` must match the campaign handle (case-insensitive), and the request URL must be `UserByScreenName` for that handle. The conditions hash of the string above is pinned as `X_FOLLOW_CONDITIONS_HASH`.

`additionParams` include `algorithmType: "proxytls"`, `launch_page: "https://x.com/<handle>"`, and `targetHandle`. The official Primus red-packet flow uses `launch_page` the same way. If the extension still needs the profile tab open, the claim page already says “Open x.com/<handle> while logged in, then prove.”

Do not fake a live-mode proof with mock data. Calibrate each Follow campaign from a real attestation.

### Binding so a proof for @A cannot be used for @B

- The attested URL includes `variables.screen_name` (the template only wildcards the query string). `fingerprintOf` hashes the full URL, method, and resolve paths, so two handles produce two fingerprints once the rule is calibrated. A global fingerprint **cannot** be precomputed in `known-calibrations.ts`.
- The GraphQL query id (`AMIBMjtxEEATh4z8V9GtRg`) sits in the **path**, not the wildcarded query string. Binding accepts any path that ends in `UserByScreenName` so a rotated query id does not fail the off-chain handle check. After calibration the fingerprint pins the **actual** attested URL (that query id + that handle). If X rotates the query id, recapture or update the DevHub template and recalibrate.
- ProofGate always checks, even before calibration: the URL is a follow-status request, `following` is STREQ `true`, and `core.screen_name` in `attConditions` (and in the URL / `data` when present) matches the campaign handle (case-insensitive).

### Limits

- **X can change this API** (GraphQL query id in the path, feature flags, JSON paths). Recapture in DevHub and recalibrate if proofs start failing.
- **A follow can be undone after the proof.** This is a snapshot. Organizers who need a later check should run a short second campaign or ask people to prove again. There is no automatic end-of-campaign re-follow.
- **Rate limits / login.** Participants must be logged into X in the same browser.
