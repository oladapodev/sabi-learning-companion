// sabi.oladapo.dev → the Sabi deployment. A plain pass-through: same paths, same methods, streaming bodies.
// It tells the server who the visitor really is (address, country) and which name they used, with a key only
// the two of them know (see server/proxy.mjs). Without that, every visitor would look like Cloudflare to the
// server's rate limits, and same-origin checks would fail.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const upstream = new URL(url.pathname + url.search, env.UPSTREAM);
    const headers = new Headers(request.headers);
    for (const name of ['x-sabi-proxy-key', 'x-sabi-host', 'x-sabi-client-ip', 'x-sabi-country']) headers.delete(name);
    headers.set('x-sabi-proxy-key', env.PROXY_KEY);
    headers.set('x-sabi-host', url.host);
    const ip = request.headers.get('cf-connecting-ip');
    if (ip) headers.set('x-sabi-client-ip', ip);
    if (request.cf && request.cf.country) headers.set('x-sabi-country', request.cf.country);
    const response = await fetch(upstream, { method: request.method, headers, body: request.body, redirect: 'manual' });
    const out = new Response(response.body, response);
    // a redirect that names the host is sent back to the public name
    const location = out.headers.get('location');
    if (location && location.startsWith(env.UPSTREAM)) out.headers.set('location', url.origin + location.slice(env.UPSTREAM.length));
    return out;
  },
};
