// @vitest-environment node
// Confirming an address and resetting a password with a mailed code. Run on the local store with the development
// outbox, and on the cloud store with mail through the real Worker (faked bindings).
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, chargeForClass, __test } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openStore } from '../server/store.mjs';
// @ts-expect-error server runtime JavaScript
import { openRemoteStore } from '../server/remoteStore.mjs';
// @ts-expect-error server runtime JavaScript
import { __mailTest, mailReady, sendMail, codeMail, maskEmail } from '../server/mail.mjs';
import { fakeCloud } from './fakeCloud';

const MIN = 60_000;
let now = Date.UTC(2026, 11, 3, 10, 0, 0);
let base = '';
let server: http.Server;
const quiet = () => {};
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-mail-'));

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', 'http://local');
  (async () => {
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    if (url.pathname === '/api/explore') {
      let raw = ''; for await (const c of req) raw += c;
      if (!(await chargeForClass(req, res, { topic: JSON.parse(raw || '{}').topic })).ok) return;
      res.writeHead(200); return res.end('{"type":"done"}\n');
    }
    res.writeHead(404); res.end();
  })().catch((e) => { res.writeHead(500); res.end(String(e)); });
}

function client() {
  const jar = new Map<string, string>();
  async function req(method: string, p: string, body?: unknown) {
    const h: Record<string, string> = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET') h['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, headers: Object.fromEntries(r.headers) };
  }
  return { jar, get: (p: string) => req('GET', p), post: (p: string, b?: unknown) => req('POST', p, b) };
}

beforeAll(async () => {
  __test.setClock(() => now);
  server = http.createServer(handler);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { __test.setClock(null); __mailTest.use(null); delete process.env.SABI_MAIL; await new Promise((ok) => server.close(ok)); });

type Box = { mails: () => { to: string; subject: string; text: string; html?: string }[] };
const KINDS = ['local store, outbox', 'cloud store, cloud mail'] as const;

function setup(kind: typeof KINDS[number]): Box {
  if (kind === 'local store, outbox') {
    const dir = tempDir();
    process.env.SABI_MAIL = 'outbox';
    __mailTest.use({ cloud: null, dir });
    __test.useStore(openStore({ dir, onFallback: quiet }));
    const file = path.join(dir, 'outbox.jsonl');
    return { mails: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
  }
  delete process.env.SABI_MAIL;
  const cloud = fakeCloud();
  __mailTest.use({ cloud: cloud.cfg, fetch: cloud.fetch });
  __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }));
  return { mails: () => cloud.mails };
}

let n = 0;
describe.each(KINDS)('mailed codes (%s)', (kind) => {
  let box: Box;
  const logs: string[] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  beforeAll(() => { box = setup(kind); });
  beforeEach(() => {
    __test.resetLimits();
    const keep = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
    console.log = keep; console.warn = keep; console.error = keep;
  });
  afterEach(() => { Object.assign(console, orig); });

  const lastCode = (to: string) => {
    const m = box.mails().filter((x) => x.to === to).at(-1);
    return m ? /Your Sabi code is (\d{6})/.exec(m.subject)![1] : null;
  };
  async function signUp() {
    const c = client(); const email = `mail${++n}@example.com`;
    const r = await c.post('/api/account/signup', { name: 'Ada', email, password: 'correct horse' });
    expect(r.status).toBe(201);
    await __test.settle();
    return { c, email, me: r.json };
  }

  it('sign-up sends a code; until it is used the account has the guest allowance', async () => {
    const { c, email, me } = await signUp();
    expect(me.user.verified).toBe(false);
    expect(me.mail).toBe(true);
    expect(me.credits).toMatchObject({ balance: 5, dailyAllowance: 5, guest: false });
    const mail = box.mails().filter((x) => x.to === email).at(-1)!;
    expect(mail.subject).toMatch(/^Your Sabi code is \d{6}$/);
    const code = lastCode(email)!;
    expect(mail.text).toBe(`Use this code to confirm your email address for Sabi.\n\n${code}\n\nThe code lasts 15 minutes.\nIf you did not ask for this, you can ignore this email.\n\nSabi · sabi.oladapo.dev`);
    expect(mail.html).toContain(code);
    expect(mail.html).not.toMatch(/<img|gradient|shadow|https?:\/\/(?!sabi)/i);
    for (let i = 0; i < 5; i++) expect((await c.post('/api/explore', { topic: `T${i}` })).status).toBe(200);
    const out = await c.post('/api/explore', { topic: 'one more' });
    expect(out.status).toBe(402);
    expect(out.json.error).toBe('You have used all your classes for today. Confirm your email address to get 20 classes a day, or come back after midnight UTC.');
    expect((await c.post('/api/account/verify', { code: code === '000000' ? '111111' : '000000' })).json.error).toBe('That code is not right, or it has ended. Ask for a new code.');
    const ok = await c.post('/api/account/verify', { code });
    expect(ok.status).toBe(200);
    expect(ok.json.user.verified).toBe(true);
    expect(ok.json.credits).toMatchObject({ balance: 20, dailyAllowance: 20, guest: false });
    const credits = await c.get('/api/account/credits');
    expect(credits.json.ledger[0]).toMatchObject({ change: 20, balance: 20, reason: 'Email confirmed' });
    expect((await c.get('/api/account/me')).json.user.verified).toBe(true);
    // once only: a second confirm changes nothing, and no new code is sent
    expect((await c.post('/api/account/verify', { code })).json.credits.balance).toBe(20);
    expect((await c.post('/api/account/verify/send')).json.error).toBe('Your email address is already confirmed.');
    expect((await c.post('/api/explore', { topic: 'now' })).status).toBe(200);
    // the next day it is the account allowance
    now += 86_400_000;
    expect((await c.get('/api/account/me')).json.credits).toMatchObject({ balance: 20, dailyAllowance: 20 });
  });

  it('a code ends after 15 minutes, and a new code replaces the old one', async () => {
    const { c, email } = await signUp();
    const first = lastCode(email)!;
    now += 15 * MIN;
    expect((await c.post('/api/account/verify', { code: first })).status).toBe(400);
    const again = await c.post('/api/account/verify/send');
    expect(again.json).toEqual({ sent: true, waitSeconds: 60 });
    const second = lastCode(email)!;
    now += MIN;
    expect((await c.post('/api/account/verify/send')).status).toBe(200);
    const third = lastCode(email)!;
    if (second !== third) expect((await c.post('/api/account/verify', { code: second })).status).toBe(400);
    expect((await c.post('/api/account/verify', { code: third })).json.user.verified).toBe(true);
  });

  it('5 wrong tries end a code', async () => {
    const { c, email } = await signUp();
    const code = lastCode(email)!;
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    for (let i = 0; i < 5; i++) expect((await c.post('/api/account/verify', { code: wrong })).status).toBe(400);
    const r = await c.post('/api/account/verify', { code });
    expect(r).toMatchObject({ status: 400, json: { error: 'That code is not right, or it has ended. Ask for a new code.' } });
    expect((await c.post('/api/account/verify', { code: 'abc' })).status).toBe(400);
  });

  it('one mail a minute and 5 an hour per address', async () => {
    const { c } = await signUp(); // the sign-up mail is the first
    const soon = await c.post('/api/account/verify/send');
    expect(soon.status).toBe(429);
    expect(soon.json.error).toBe('A code was sent a moment ago. Wait a minute before you ask for another one.');
    expect(soon.json.waitSeconds).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) { now += MIN; expect((await c.post('/api/account/verify/send')).status).toBe(200); }
    now += MIN;
    const hour = await c.post('/api/account/verify/send');
    expect(hour.status).toBe(429);
    expect(hour.json.error).toBe('Too many codes were sent to this address. Wait an hour and try again.');
    now += 60 * MIN;
    expect((await c.post('/api/account/verify/send')).status).toBe(200);
  });

  it('forgot password answers the same for a known and an unknown address', async () => {
    const { email } = await signUp();
    now += MIN; // the sign-up mail went a moment ago
    const before = box.mails().length;
    const known = await client().post('/api/account/password/forgot', { email: email.toUpperCase() });
    const unknown = await client().post('/api/account/password/forgot', { email: 'nobody-here@example.com' });
    for (const h of [known.headers, unknown.headers]) { delete h.date; delete h['keep-alive']; }
    expect(known).toEqual(unknown);
    expect(known).toMatchObject({ status: 200, json: { sent: true } });
    await __test.settle();
    expect(box.mails().length).toBe(before + 1);
    expect(box.mails().at(-1)!.to).toBe(email);
    expect(box.mails().at(-1)!.text).toMatch(/^Use this code to set a new password for your Sabi account\./);
    expect((await client().post('/api/account/password/forgot', { email: 'not an email' })).status).toBe(400);
    // within the minute: still the same answer, but no second mail
    expect((await client().post('/api/account/password/forgot', { email })).json).toEqual({ sent: true });
    await __test.settle();
    expect(box.mails().length).toBe(before + 1);
  });

  it('reset needs the right code, signs every other device out, and confirms the address', async () => {
    const { c, email } = await signUp();
    const phone = client();
    await phone.post('/api/account/login', { email, password: 'correct horse' });
    now += MIN;
    await client().post('/api/account/password/forgot', { email });
    await __test.settle();
    const code = lastCode(email)!;
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const browser = client();
    const bad = await browser.post('/api/account/password/reset', { email, code: wrong, password: 'brand new pass' });
    const nobody = await browser.post('/api/account/password/reset', { email: 'nobody-here@example.com', code, password: 'brand new pass' });
    expect(bad).toMatchObject({ status: 400, json: { error: 'That code is not right, or it has ended. Ask for a new code.' } });
    expect(nobody.status).toBe(bad.status); expect(nobody.json).toEqual(bad.json);
    expect((await browser.post('/api/account/password/reset', { email, code, password: 'short' })).json.error).toBe('Your password must be at least 8 characters.');
    const ok = await browser.post('/api/account/password/reset', { email, code, password: 'brand new pass' });
    expect(ok.status).toBe(200);
    expect(ok.json.user).toMatchObject({ email, verified: true });
    expect(ok.json.credits).toMatchObject({ balance: 20, dailyAllowance: 20 });
    expect((await browser.get('/api/account/me')).json.user.email).toBe(email);
    expect((await phone.get('/api/account/me')).json.user).toBeNull();
    expect((await c.get('/api/account/me')).json.user).toBeNull();
    expect((await client().post('/api/account/login', { email, password: 'correct horse' })).status).toBe(401);
    expect((await client().post('/api/account/login', { email, password: 'brand new pass' })).status).toBe(200);
    // the code worked once
    expect((await client().post('/api/account/password/reset', { email, code, password: 'another pass 2' })).status).toBe(400);
  });

  it('never logs a code, a password or a whole address', () => {
    const all = logs.join('\n');
    expect(all).not.toMatch(/\b\d{6}\b/);
    expect(all).not.toMatch(/mail\d+@example\.com/);
    expect(all).not.toMatch(/correct horse|brand new pass/);
    expect(all).toMatch(/m\*\*\*@example\.com/);
  });
});

describe('mail settings', () => {
  const keep = process.env.SABI_MAIL;
  afterEach(() => { __mailTest.use(null); if (keep === undefined) delete process.env.SABI_MAIL; else process.env.SABI_MAIL = keep; });

  it('without a mail service: nothing to confirm, and the outbox does not count', async () => {
    delete process.env.SABI_MAIL;
    const dir = tempDir();
    __mailTest.use({ cloud: null, dir });
    __test.useStore(openStore({ dir, onFallback: quiet }));
    expect(mailReady()).toBe(false);
    const c = client();
    const r = await c.post('/api/account/signup', { name: 'Ada', email: `plain${++n}@example.com`, password: 'correct horse' });
    expect(r.json).toMatchObject({ mail: false, user: { verified: true }, credits: { balance: 20, dailyAllowance: 20 } });
    expect((await c.post('/api/account/verify/send')).status).toBe(409);
    expect(await client().post('/api/account/password/forgot', { email: 'a@example.com' })).toMatchObject({ status: 503, json: { error: 'This website cannot send email yet, so a password cannot be reset here.' } });
    // the development outbox still keeps a mail when asked to send one
    const orig = console.log; const lines: string[] = []; console.log = (m: string) => { lines.push(m); };
    try { await sendMail({ to: 'dev@example.com', ...codeMail('verify', '123456') }); } finally { console.log = orig; }
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.jsonl'), 'utf8').trim());
    expect(saved).toMatchObject({ to: 'dev@example.com', subject: 'Your Sabi code is 123456' });
    expect(lines).toEqual([`[mail] no mail service is set up: the mail to d***@example.com was written to ${path.join(dir, 'outbox.jsonl')}`]);
  });

  it('SABI_MAIL=off sends nothing at all', async () => {
    process.env.SABI_MAIL = 'off';
    const dir = tempDir();
    __mailTest.use({ cloud: { url: 'https://x.test/__sabi', key: 'k' }, dir });
    expect(mailReady()).toBe(false);
    await expect(sendMail({ to: 'a@example.com', subject: 's', text: 't' })).rejects.toThrow(/off/);
    expect(fs.existsSync(path.join(dir, 'outbox.jsonl'))).toBe(false);
  });

  it('masks addresses for the logs', () => {
    expect(maskEmail('ada@example.com')).toBe('a***@example.com');
    expect(maskEmail('nothing')).toBe('***');
  });
});
