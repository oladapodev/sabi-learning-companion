# sabi.oladapo.dev (Cloudflare Worker)

The domain `oladapo.dev` is on Cloudflare. This Worker is attached to `sabi.oladapo.dev` as a custom domain and passes every request on to the Sabi deployment on Vercel (`UPSTREAM` in `wrangler.toml`).

Why a Worker and not a DNS record: a Worker custom domain needs only the Workers permissions of `wrangler login`; Cloudflare then makes the DNS record and the certificate itself. A plain record (`A sabi 76.76.21.21`, DNS only) pointing straight at Vercel is simpler and one hop shorter. If you add that record, delete this Worker's custom domain first.

## How the server knows who is visiting

Through a proxy the server would see Cloudflare's address and Vercel's host name. The Worker sends the visitor's address, country and the public host name with a key (`PROXY_KEY` here, `SABI_PROXY_KEY` on the server). `server/proxy.mjs` checks the key and puts the request back the way it was at the public door. Without the key those headers are thrown away.

## Deploy

```bash
cd infra/cloudflare-proxy
npx wrangler deploy                 # needs: wrangler login
npx wrangler secret put PROXY_KEY   # once; the same value goes into the server's SABI_PROXY_KEY
```

Limits: the free Workers plan allows 100,000 requests a day. One visit is about 20 requests.
