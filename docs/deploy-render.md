# Deploying the API on Render (free) with Neon Postgres

The web app stays on Vercel. Only the API moves to Render, and all data lives in Neon Postgres, so no computer of yours needs to be on.

## 1. Neon

1. Create a project and a database. Pick a region close to the Render region in `render.yaml` (Singapore).
2. Copy the **pooled** connection string (the host contains `-pooler`). It must end with `?sslmode=require`.

## 2. Render

1. New → Blueprint, pick this repo. `render.yaml` creates the `proofgate-api` web service on the free plan.
2. Fill in the five secret variables when asked (table below).
3. After the first deploy, open `https://<name>.onrender.com/health`. It should return `{"ok":true,...}`.

The free plan sleeps after about 15 minutes without traffic. The first request after that takes roughly 30 to 60 seconds. The schema is created on start; nothing to run by hand.

## 3. Environment variables

Set by `render.yaml` (no action needed):

| Name | Value / source |
| --- | --- |
| `NODE_VERSION` | `22` |
| `PROOFGATE_MODE` | `live` |
| `HOST` | `0.0.0.0`. The port comes from Render's `PORT`. |
| `ADMIN_AUTH` | `token` |
| `TRUST_PROXY` | `1`. Lets rate limits see the real visitor address behind Render's proxy. |
| `CHAIN_ID` | `97` (BNB Smart Chain testnet) |
| `BSC_TESTNET_RPC` | public RPC URL |
| `PRIMUS_VERIFIER_ADDRESS` | verifier contract address |
| `PROOFGATE_CONTRACT_ADDRESS` | deployed ProofGate contract |
| `X_FOLLOW_TEMPLATE_ID` | public template id |
| `SUPER_ADMINS` | wallet(s) allowed to manage every campaign |
| `CORS_ORIGIN` | comma-separated web origins; also the allowed sign-in sites (see below) |

Secrets you enter in the Render dashboard (`sync: false`):

| Name | Where the value comes from |
| --- | --- |
| `DATABASE_URL` | Neon pooled connection string |
| `PRIMUS_APP_ID` | Primus DevHub project |
| `PRIMUS_APP_SECRET` | Primus DevHub project. Rotate it in DevHub and enter the new one. |
| `ADMIN_TOKEN` | a new long random value (for example `openssl rand -hex 32`) |
| `DEPLOYER_PRIVATE_KEY` | optional funded BSC testnet key, used only to close or schedule published lists from the server. Leave empty to turn that off. |

## 4. Wallet sign-in and CORS

- `CORS_ORIGIN` lists the **web** origins (the Vercel site), not the API address.
- Wallet sign-in uses the same list. The message a wallet signs names the site the visitor is on, and the API accepts it only if that origin is in `CORS_ORIGIN`.
- The API's own `onrender.com` address does not go in `CORS_ORIGIN`. Add a Vercel origin there only when the web app gets a new address.

## 5. Point the web app at the API

In the Vercel project `proofgate`, set `NEXT_PUBLIC_API_URL` to `https://<name>.onrender.com` (no trailing slash) for Production, then redeploy.

## 6. Move the existing data

Export from the old machine, then import into Neon once:

```bash
# on the machine that has the SQLite file
npm run export:data -w server
# anywhere with the export file and the Neon URL
DATABASE_URL='<neon pooled url>' npm run import:data -w server -- path/to/export.json --dry-run
DATABASE_URL='<neon pooled url>' npm run import:data -w server -- path/to/export.json
```

The import is safe to repeat: rows that already exist are kept. Sign-in sessions are not copied (people sign in again); add `--with-sessions` to keep unexpired ones.

## Local development

Without `DATABASE_URL` the API keeps using a local SQLite file (`SQLITE_PATH`). With it, the API uses Postgres. To run the tests against Postgres: `TEST_DATABASE_URL=postgres://… npm test -w server` (each test gets its own schema).
