// A stand-in for Cloudflare in tests: the real Worker (infra/cloudflare-proxy/src/index.js) with a fake env.DB
// backed by node:sqlite in memory, and a fake env.EMAIL that keeps the mails. env.DB behaves like D1 where it matters:
// prepare().bind() then batch() runs every statement in one transaction (all or none), and BLOBs come back as
// arrays of numbers.
/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
// @ts-expect-error Worker runtime JavaScript
import worker from '../infra/cloudflare-proxy/src/index.js';

export const CLOUD_KEY = 'c'.repeat(48);
export const CLOUD_URL = 'https://sabi.test/__sabi';

type Bound = { sql: string; params: unknown[] };
export type Mail = { to: string; from: { email: string; name: string }; subject: string; text: string; html?: string };

const ROWS = /^\s*(SELECT|WITH)\b|\bRETURNING\b/i;
const toD1 = (v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v);

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let calls = 0;
  const run = ({ sql, params }: Bound) => {
    const st = db.prepare(sql);
    const p = params.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x)) as never[];
    let results: Record<string, unknown>[] = [];
    if (ROWS.test(sql)) results = (st.all(...p) as Record<string, unknown>[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toD1(v)])));
    else st.run(...p);
    const writes = /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);
    const changes = writes ? Number((db.prepare('SELECT changes() AS n').get() as { n: number }).n) : 0;
    return { results, success: true, meta: { changes } };
  };
  const prepare = (sql: string) => {
    const bound: Bound = { sql, params: [] };
    return {
      bind: (...params: unknown[]) => ({ ...bound, params }),
      first: async (col?: string) => { const r = db.prepare(sql).get() as Record<string, unknown> | undefined; return r ? (col ? r[col] : r) : null; },
    };
  };
  const DB = {
    prepare,
    async batch(stmts: Bound[]) {
      calls++;
      db.exec('BEGIN');
      try { const out = stmts.map(run); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return { DB, raw: db, get calls() { return calls; } };
}

/** The Worker with fake bindings, plus a fetch for the server's remote store and mail that goes to it. */
export function fakeCloud({ delay = true } = {}) {
  const d1 = fakeD1();
  const mails: Mail[] = [];
  let down = false;
  const env = {
    UPSTREAM: 'https://upstream.test', PROXY_KEY: 'p'.repeat(40), CLOUD_KEY, MAIL_FROM: 'hello@sabi.oladapo.dev', MAIL_NAME: 'Sabi',
    DB: d1.DB,
    EMAIL: { async send(m: Mail) { mails.push(m); return { messageId: `m${mails.length}` }; } },
  };
  // Each call waits a random moment first, so two requests at once really interleave between round trips.
  const fetch = async (url: string | URL, init?: RequestInit) => {
    if (down) throw new TypeError('fetch failed');
    if (delay) await new Promise((r) => setTimeout(r, Math.random() * 4));
    return worker.fetch(new Request(url, init), env) as Promise<Response>;
  };
  return { env, d1, mails, fetch, worker, cfg: { url: CLOUD_URL, key: CLOUD_KEY }, setDown(v: boolean) { down = v; } };
}
