// @vitest-environment node
import { describe, it, expect } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { fromProxy } from '../server/proxy.mjs';

const req = (headers: Record<string, string>) => ({ headers: { host: 'sabi-three-chi.vercel.app', 'x-vercel-forwarded-for': '104.16.0.1', ...headers } });

describe('requests that come through our own proxy', () => {
  it('with the right key: the public host, the visitor\'s address and country are put back', () => {
    const r = req({ 'x-sabi-proxy-key': 'k'.repeat(40), 'x-sabi-host': 'sabi.oladapo.dev', 'x-sabi-client-ip': '197.210.1.2', 'x-sabi-country': 'NG' });
    expect(fromProxy(r, 'k'.repeat(40))).toBe(true);
    expect(r.headers).toEqual({ host: 'sabi.oladapo.dev', 'x-vercel-forwarded-for': '197.210.1.2', 'x-forwarded-for': '197.210.1.2', 'x-vercel-ip-country': 'NG' });
  });
  it('with a wrong key, or none: nothing is trusted and the extra headers are removed', () => {
    for (const key of ['wrong', '']) {
      const r = req({ 'x-sabi-proxy-key': key, 'x-sabi-host': 'evil.example', 'x-sabi-client-ip': '1.2.3.4', 'x-sabi-country': 'XX' });
      expect(fromProxy(r, 'k'.repeat(40))).toBe(false);
      expect(r.headers).toEqual({ host: 'sabi-three-chi.vercel.app', 'x-vercel-forwarded-for': '104.16.0.1' });
    }
  });
  it('a server with no key set trusts nobody', () => {
    const r = req({ 'x-sabi-proxy-key': '', 'x-sabi-host': 'evil.example' });
    expect(fromProxy(r, undefined)).toBe(false);
    expect(r.headers.host).toBe('sabi-three-chi.vercel.app');
  });
  it('bad values are ignored even with the right key', () => {
    const r = req({ 'x-sabi-proxy-key': 'key-key-key', 'x-sabi-host': 'bad host/with path', 'x-sabi-client-ip': 'not an ip!', 'x-sabi-country': 'nigeria' });
    expect(fromProxy(r, 'key-key-key')).toBe(true);
    expect(r.headers).toEqual({ host: 'sabi-three-chi.vercel.app', 'x-vercel-forwarded-for': '104.16.0.1' });
  });
});
