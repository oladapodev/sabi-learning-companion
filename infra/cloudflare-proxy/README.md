# sabi.oladapo.dev (Cloudflare Worker)

The domain `oladapo.dev` is on Cloudflare. This Worker is attached to `sabi.oladapo.dev` as a custom domain and does two jobs:

1. It passes every request on to the Sabi deployment on Vercel (`UPSTREAM` in `wrangler.toml`).
2. It gives the Sabi server a database and mail, which Vercel cannot keep. Accounts live in Cloudflare D1 (database `sabi`, binding `DB`). Mail goes out through Cloudflare Email Service (binding `EMAIL`), from `hello@sabi.oladapo.dev`.

Why a Worker and not a DNS record: a Worker custom domain needs only the Workers permissions of `wrangler login`; Cloudflare then makes the DNS record and the certificate itself.

## How the server knows who is visiting

Through a proxy the server would see Cloudflare's address and Vercel's host name. The Worker sends the visitor's address, country and the public host name with a key (`PROXY_KEY` here, `SABI_PROXY_KEY` on the server). `server/proxy.mjs` checks the key and puts the request back the way it was at the public door. Without the key those headers are thrown away.

## The server's database and mail

Three routes are for the Sabi server only. They need the header `x-sabi-cloud-key` with the secret `CLOUD_KEY` (the same value is `SABI_CLOUD_KEY` on the server). With a wrong key, or none, the answer is the same plain 404 as for an unknown page and nothing runs. These routes are never passed on to Vercel, and the header is removed from every request that is passed on.

| Route | What it does |
|---|---|
| `POST /__sabi/db` | `{ batch: [{ sql, params }] }`, 1 to 20 statements, one statement per entry, at most 100 values each, body at most 3 MB. Runs them as one D1 batch: all of them happen or none. Answers `{ results: [{ rows, changes }] }`. BLOB values travel as `{ "$b64": "..." }` |
| `POST /__sabi/mail` | `{ to, subject, text, html }`, body at most 200 KB. Sends one mail from `MAIL_FROM` with the name `MAIL_NAME` |
| `GET /__sabi/health` | `{ ok: true, db, mail }`: whether the database answers and whether mail is set up |

The server makes the tables itself the first time it uses the database (`server/remoteStore.mjs`). A small table `meta` holds which schema version is there.

## Deploy

Once:

```bash
cd infra/cloudflare-proxy
npx wrangler login
npx wrangler secret put PROXY_KEY   # if not set yet; the same value is SABI_PROXY_KEY on the server
npx wrangler secret put CLOUD_KEY   # a new long random value, not the same as PROXY_KEY
```

A good random value: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

Then, and after every change to this folder:

```bash
npx wrangler deploy --dry-run       # checks the config and lists the bindings: DB, EMAIL, and the vars
npx wrangler deploy
```

On the server (Vercel project settings, Production), set:

| Name | Value |
|---|---|
| `SABI_CLOUD_URL` | `https://sabi.oladapo.dev/__sabi` |
| `SABI_CLOUD_KEY` | the same value as `CLOUD_KEY` |

and deploy the server again. With both set, accounts open on the website, the database is D1, and mail is on.

Check:

```bash
curl -s https://sabi.oladapo.dev/__sabi/health -H "x-sabi-cloud-key: $CLOUD_KEY"   # {"ok":true,"db":true,"mail":true}
curl -s -o /dev/null -w '%{http_code}\n' https://sabi.oladapo.dev/__sabi/health  # 404
curl -s https://sabi.oladapo.dev/api/account/me                                   # "persistent":true,"mail":true
```

Email Sending must be turned on for `sabi.oladapo.dev` in Cloudflare (it is). The `[[send_email]]` binding only allows `hello@sabi.oladapo.dev` as the sender.

Limits: the free Workers plan allows 100,000 requests a day. One visit is about 20 requests, and each account request from the server adds one or two.
