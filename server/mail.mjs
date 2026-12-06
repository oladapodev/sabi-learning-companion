// Sending email: the codes that confirm an address and reset a password (server/accounts.mjs).
// Two ways out:
//   - cloud: SABI_CLOUD_URL and SABI_CLOUD_KEY set → POST <SABI_CLOUD_URL>/mail to the Worker on the public address,
//     which sends through Cloudflare Email Service from hello@sabi.oladapo.dev (infra/cloudflare-proxy).
//   - outbox (development): each mail is one JSON line in <data dir>/outbox.jsonl, so a developer can read the code.
//     SABI_MAIL=off turns this off too. It does not count as "able to send mail" unless SABI_MAIL=outbox.
// Logs never hold a code, a body or the key; an address only as a***@domain.
import fs from 'node:fs';
import path from 'node:path';
import { cloudConfig, cloudCall } from './remoteStore.mjs';
import { defaultDataDir } from './store.mjs';

let override = null; // tests: { cloud: { url, key } | null, fetch, dir }

/** Tests: choose the transport. Pass null to go back to the environment. */
export const __mailTest = { use(o) { override = o; } };

const mode = () => String(process.env.SABI_MAIL || '').trim().toLowerCase();
const cloud = () => (override ? override.cloud ?? null : cloudConfig());
const outboxFile = () => path.join(override?.dir || defaultDataDir(), 'outbox.jsonl');

/** a***@example.com */
export const maskEmail = (email) => {
  const s = String(email || ''); const at = s.lastIndexOf('@');
  return at > 0 ? `${s[0]}***${s.slice(at)}` : '***';
};

/** Can this server really send mail? True with the cloud, or when SABI_MAIL=outbox makes the outbox count. */
export function mailReady() {
  if (mode() === 'off') return false;
  if (cloud()) return true;
  return mode() === 'outbox';
}

/** Send one mail. Throws when it could not go out. */
export async function sendMail({ to, subject, text, html }) {
  if (mode() === 'off') throw new Error('mail is turned off (SABI_MAIL=off)');
  const cfg = cloud();
  if (cfg) {
    await cloudCall(cfg, 'mail', { to, subject, text, html }, override?.fetch || globalThis.fetch);
    console.log(`[mail] sent a mail to ${maskEmail(to)}`);
    return { via: 'cloud' };
  }
  const file = outboxFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), to, subject, text, html })}\n`);
  console.log(`[mail] no mail service is set up: the mail to ${maskEmail(to)} was written to ${file}`);
  return { via: 'outbox' };
}

// ---------- the mails ----------
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PURPOSE = {
  verify: 'Use this code to confirm your email address for Sabi.',
  reset: 'Use this code to set a new password for your Sabi account.',
};

/** The mail with a code. kind: 'verify' | 'reset'. Plain text and a small HTML page, both. */
export function codeMail(kind, code) {
  const lines = [
    PURPOSE[kind],
    '',
    code,
    '',
    'The code lasts 15 minutes.',
    'If you did not ask for this, you can ignore this email.',
    '',
    'Sabi · sabi.oladapo.dev',
  ];
  const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Your Sabi code</title></head>
<body style="margin:0;padding:0;background:#ffffff;color:#000000;font-family:${font};">
<div style="max-width:480px;margin:0 auto;padding:32px 24px;">
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;">${escape(PURPOSE[kind])}</p>
<p style="margin:0 0 24px;font-size:32px;line-height:1.2;font-weight:600;letter-spacing:0.3em;">${escape(code)}</p>
<p style="margin:0 0 8px;font-size:16px;line-height:1.5;">The code lasts 15 minutes.</p>
<p style="margin:0 0 32px;font-size:16px;line-height:1.5;">If you did not ask for this, you can ignore this email.</p>
<p style="margin:0;font-size:12px;line-height:1.5;color:#000000;">Sabi · sabi.oladapo.dev</p>
</div>
</body></html>`;
  return { subject: `Your Sabi code is ${code}`, text: lines.join('\n'), html };
}
