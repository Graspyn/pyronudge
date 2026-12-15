# infra/collect: the upload API of contributions

The reference endpoint that installs send their contributions to when the user said yes (spec 94c). It is a
Cloudflare Worker with one R2 bucket. Nothing in this repository deploys it: you run the steps below yourself. The
privacy notice it serves is [docs/privacy.md](../../docs/privacy.md).

## What it does

| Route | What |
|---|---|
| `GET /v1/info` | Who runs the endpoint, where data is kept, for how long, the limits. The app shows this in Settings. |
| `POST /v1/bundles` | One bundle (JSON, header `x-install-key`). Checked against the schema in `app/shared/src/contribute.ts`, items that fail the server-side safety check dropped, stored under the install id. |
| `GET /v1/installs/:id` | What is stored under an install id (needs that install's key). |
| `DELETE /v1/installs/:id` | Deletes everything stored under it and leaves a tombstone, so the nightly job drops it too. |

Limits: 4 MB per bundle, 200 items, 20 requests a minute per IP and per install, 200 bundles a day per install. The
first bundle of an install registers a hash of its install key; later requests must carry the same key. The Worker
keeps no request logs (`observability` off) and never stores IP addresses; the IP is only a rate-limit key.

R2 layout: `bundles/<installId>/<day>-<bundleId>.json`, `installs/<installId>.json`, `deleted/<installId>`.

## Cost

Free for a long time. Workers free plan: 100,000 requests a day. R2 free tier: 10 GB stored, 1 million writes and
10 million reads a month, no egress fees. A bundle is usually a few KB to a few hundred KB; an install sends at most
one every 15 minutes while someone works. The nightly GitHub Action is free on a public repository. If usage ever
outgrows that, R2 costs about 0.015 USD per GB-month beyond the free 10 GB.

## Deploy (about 15 minutes)

You need a Cloudflare account and Node 22. All commands run in this folder.

1. Log in: `npx wrangler@4 login`
2. Make the bucket in the EU jurisdiction:
   `npx wrangler@4 r2 bucket create fx-collect --jurisdiction eu`
3. Delete uploads after 365 days (matches `RETENTION_DAYS` and the privacy notice):
   `npx wrangler@4 r2 bucket lifecycle add fx-collect expire-bundles bundles/ --expire-days 365 --jurisdiction eu`
4. In `wrangler.toml`, set `OPERATOR_CONTACT` to an email address or contact page. The app shows it as "Run by".
   Change `PRIVACY_URL` if your notice lives elsewhere.
5. Deploy: `npx wrangler@4 deploy`. Wrangler prints the address, e.g. `https://fx-collect.<you>.workers.dev`.
6. Check it: `curl https://fx-collect.<you>.workers.dev/v1/info`
7. Point installs at it: put the address in `DEFAULT_CONTRIBUTE_ENDPOINT` in `app/api/src/config.ts`, so every
   install has it built in and users only flip the one sharing switch. One install can override it with
   `CONTRIBUTE_ENDPOINT=...` in `.env` (`CONTRIBUTE_ENDPOINT=off` turns it off). With an endpoint, the app asks each
   user once at first run; users who already switched sharing on start sending by themselves.

## Let the nightly job read the bucket

1. Cloudflare dashboard, R2, "Manage API tokens", create a token with **Object Read only** on the `fx-collect`
   bucket. Note the access key id, the secret and the S3 endpoint for the EU jurisdiction
   (`https://<account id>.eu.r2.cloudflarestorage.com`).
2. In the GitHub repository, Settings, Secrets and variables, Actions, add the secrets `R2_ENDPOINT`, `R2_BUCKET`
   (`fx-collect`), `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
3. The signing key and switching the job on are in [knowledge/README.md](../../knowledge/README.md).

## Run it locally

`npx wrangler@4 dev` serves it at `http://127.0.0.1:8787` with a local bucket; set
`CONTRIBUTE_ENDPOINT=http://127.0.0.1:8787` to try the whole flow. `npm test` here runs the handler tests with an
in-memory bucket.
