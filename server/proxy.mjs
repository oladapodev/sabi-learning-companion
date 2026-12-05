// When the site is reached through our own proxy (infra/cloudflare-proxy: a Cloudflare Worker on the public
// address that passes requests on to the host), the server would see the proxy's address and the host's name
// instead of the visitor's address and the public name. The proxy sends both, with a key only it and the server
// know. With the right key, the request is put back the way it was at the public door, so every check after this
// (same-origin, rate limits, country) works unchanged. Without the key the extra headers are removed, so nobody
// can pretend to be someone else by sending them.
import { timingSafeEqual } from 'node:crypto';

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/i;
const IP = /^[0-9a-f.:]{3,45}$/i;

export function fromProxy(req, key = process.env.SABI_PROXY_KEY) {
  const h = req.headers;
  const trusted = !!key && same(h['x-sabi-proxy-key'], key);
  const host = String(h['x-sabi-host'] || ''), ip = String(h['x-sabi-client-ip'] || ''), country = String(h['x-sabi-country'] || '');
  delete h['x-sabi-proxy-key']; delete h['x-sabi-host']; delete h['x-sabi-client-ip']; delete h['x-sabi-country'];
  if (!trusted) return false;
  if (HOST.test(host)) h.host = host;
  if (IP.test(ip)) { h['x-vercel-forwarded-for'] = ip; h['x-forwarded-for'] = ip; }
  if (/^[A-Z]{2}$/.test(country)) h['x-vercel-ip-country'] = country;
  return true;
}
