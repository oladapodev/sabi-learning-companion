// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { accountsOpen } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { defaultDataDir } from '../server/store.mjs';
import { detectOs, fileUrl, RELEASE } from '../src/landing/downloads';

const keep = { ...process.env };
afterEach(() => { for (const k of ['VERCEL', 'SABI_ACCOUNTS', 'SABI_DATA_DIR']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } });

describe('a hosted website without storage that lasts', () => {
  it('keeps accounts closed on Vercel unless told otherwise, and open everywhere else', () => {
    delete process.env.VERCEL; delete process.env.SABI_ACCOUNTS;
    expect(accountsOpen()).toBe(true);
    process.env.VERCEL = '1';
    expect(accountsOpen()).toBe(false);
    process.env.SABI_ACCOUNTS = 'on';
    expect(accountsOpen()).toBe(true);
    delete process.env.VERCEL; process.env.SABI_ACCOUNTS = 'off';
    expect(accountsOpen()).toBe(false);
  });
  it('writes its data where the host allows', () => {
    delete process.env.SABI_DATA_DIR; process.env.VERCEL = '1';
    expect(defaultDataDir()).toBe('/tmp/sabi/data');
    process.env.SABI_DATA_DIR = '/var/lib/sabi';
    expect(defaultDataDir()).toBe('/var/lib/sabi');
  });
});

describe('downloads on the landing page', () => {
  it('knows which computer the person is on', () => {
    expect(detectOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(detectOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(detectOs('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(detectOs('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('phone');
    expect(detectOs('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('phone');
    expect(detectOs('')).toBe('other');
  });
  it('links to files whose names do not change between versions', () => {
    for (const k of ['appImage', 'deb', 'windows'] as const) {
      expect(fileUrl(k)).toMatch(/^https:\/\/github\.com\/oladapodev\/sabi-releases\/releases\/latest\/download\/[\w.-]+$/);
      expect(RELEASE.files[k]).not.toMatch(/\d+\.\d+\.\d+/);
    }
  });
});
