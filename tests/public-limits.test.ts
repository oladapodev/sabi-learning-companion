import { describe, it, expect, vi, afterEach } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { publicDemoLimit } from '../server/publicLimits.mjs';
const response = () => ({ writeHead: vi.fn(), end: vi.fn() });
afterEach(() => { vi.unstubAllEnvs(); });
describe('public demo guard', () => {
  it('does not alter local development', () => {
    const res = response();
    expect(publicDemoLimit({ headers: {}, socket: {} }, res, new URL('http://sabi/api/explore'))).toBe(true);
  });
  it('rejects cross-site synthesis without exposing secrets', () => {
    vi.stubEnv('SABI_PUBLIC_DEMO', '1');
    const res = response();
    expect(publicDemoLimit({ headers: { host: 'sabi.vercel.app', origin: 'https://elsewhere.test' } }, res, new URL('http://sabi/api/tts'))).toBe(false);
    expect(res.writeHead).toHaveBeenCalledWith(403);
  });
  it('caps explanation requests per visitor', () => {
    vi.stubEnv('SABI_PUBLIC_DEMO', '1');
    const req = { headers: { host: 'sabi.vercel.app' }, socket: { remoteAddress: 'test-visitor' } };
    for (let i = 0; i < 20; i++) expect(publicDemoLimit(req, response(), new URL('http://sabi/api/explore'))).toBe(true);
    const res = response();
    expect(publicDemoLimit(req, res, new URL('http://sabi/api/explore'))).toBe(false);
    expect(res.writeHead.mock.calls[0][0]).toBe(429);
    expect(publicDemoLimit(req, response(), new URL('http://sabi/api/status'))).toBe(true);
  });
});
