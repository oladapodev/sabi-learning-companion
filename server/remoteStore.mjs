// The account store on Cloudflare D1, reached through the Worker on the public address (infra/cloudflare-proxy).
// The Worker answers POST <SABI_CLOUD_URL>/db with { batch: [{ sql, params }] } and runs the statements as ONE
// D1 batch, which is a transaction: all of them happen or none. Every method of this store is one such call, built
// from the same SQL as the local sqlite store (OPS in store.mjs), so the two cannot drift.
// BLOB values cross as { "$b64": "..." } both ways.
import { MIGRATIONS, migrationStatements, sqlMethods } from './store.mjs';

const TIMEOUT_MS = 8000;

/** { url, key } when both SABI_CLOUD_URL and SABI_CLOUD_KEY are set, else null. */
export function cloudConfig(env = process.env) {
  const url = String(env.SABI_CLOUD_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SABI_CLOUD_KEY || '').trim();
  if (!url || !key) return null;
  try { const u = new URL(url); if (u.protocol !== 'https:' && u.protocol !== 'http:') return null; } catch { return null; }
  return { url, key };
}

/** The cloud could not be reached, or answered with a server error. Routes turn this into a plain 503. */
export class StoreUnavailable extends Error { constructor(message) { super(message); this.code = 'STORE_DOWN'; } }

const encode = (v) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Uint8Array) return { $b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
  return v;
};
const decode = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? Buffer.from(v.$b64, 'base64') : v);
const decodeRow = (r) => { const out = {}; for (const k of Object.keys(r)) out[k] = decode(r[k]); return out; };

/** POST to one of the Worker's internal routes. Errors never carry the key or the SQL parameters. */
export async function cloudCall(cfg, route, body, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(`${cfg.url}/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sabi-cloud-key': cfg.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new StoreUnavailable(`the cloud did not answer (${e?.name === 'TimeoutError' ? 'timed out' : 'network error'})`);
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (res.status === 404) throw new StoreUnavailable('the cloud refused the key or the route (404)');
  if (res.status >= 500 && !(json && json.error)) throw new StoreUnavailable(`the cloud answered ${res.status}`);
  if (!res.ok) {
    const e = new Error(`the cloud answered ${res.status}: ${String(json?.error || '').slice(0, 200)}`);
    if (res.status >= 500 && /network|timeout|overloaded|unavailable|reset/i.test(String(json?.error))) throw new StoreUnavailable(e.message);
    throw e;
  }
  return json;
}

/**
 * Open the D1 store. cfg: { url, key } (see cloudConfig). fetch: injectable for tests.
 * The schema is checked once per server instance, before the first use.
 */
export function openRemoteStore(cfg, { fetch: fetchImpl = globalThis.fetch, log = (m) => console.warn(`[accounts] ${m}`) } = {}) {
  const send = async (batch) => {
    const json = await cloudCall(cfg, 'db', { batch: batch.map(({ sql, params }) => ({ sql, params: params.map(encode) })) }, fetchImpl);
    if (!json || !Array.isArray(json.results) || json.results.length !== batch.length) throw new Error('the cloud answered with an unexpected shape');
    return json.results.map((r) => ({ rows: (r.rows || []).map(decodeRow), changes: Number(r.changes || 0) }));
  };

  // Schema: a small meta table holds how many MIGRATIONS ran. Each migration and its new number go in one batch, so a
  // migration happens whole or not at all. When two instances start at once, the second one's batch fails (the table
  // or column is already there), rolls back, and it reads the number again.
  let ready = null;
  const readVersion = async () => {
    const r = await send([
      { sql: 'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)', params: [] },
      { sql: "SELECT value FROM meta WHERE key = 'schema'", params: [] },
    ]);
    return Number(r[1].rows[0]?.value ?? 0);
  };
  const migrate = async () => {
    let version = await readVersion();
    while (version < MIGRATIONS.length) {
      const batch = [
        ...migrationStatements(MIGRATIONS[version]).map((sql) => ({ sql, params: [] })),
        { sql: "INSERT INTO meta (key, value) VALUES ('schema', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE meta.value = ?2", params: [version + 1, version] },
      ];
      try { await send(batch); version += 1; log(`cloud database schema is now version ${version}`); }
      catch (e) {
        if (e instanceof StoreUnavailable) throw e;
        const now = await readVersion();
        if (now <= version) throw e;
        version = now;
      }
    }
  };
  const exec = async (batch) => {
    if (!ready) ready = migrate().catch((e) => { ready = null; throw e; });
    await ready;
    return send(batch);
  };

  // Every method in OPS is one round trip.
  return {
    kind: 'remote', persistent: true, file: null,
    // D1 keeps at most 2,000,000 bytes in one row; the class body is a BLOB in a row with a few short fields.
    limits: { classStored: 1_900_000 },
    ...sqlMethods(exec),
    close() {},
  };
}
