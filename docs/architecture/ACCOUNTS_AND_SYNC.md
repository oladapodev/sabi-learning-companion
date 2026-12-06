# Accounts and sync

Code: `server/accounts.mjs`, `server/accountSync.mjs`, `server/store.mjs`, `server/remoteStore.mjs`, `server/mail.mjs`; client in `src/lib/account.ts`, `src/lib/sync.ts`, `src/lib/syncPlan.ts`, `src/app/useAccount.tsx`, `src/app/usePrefsSync.ts`.

## Guests and accounts

- A **guest** needs no sign-up. A guest cookie (`sabi_gid`) holds their daily credits. Their classes stay on the device.
- An **account** has an email, a name and a password (scrypt). Signing in sets an httpOnly session cookie (`sabi_sid`). Every device is its own session and can be signed out from the Sessions page.

Writes need JSON and a same-origin request (the CSRF check compares the Origin with the Host; this is why the Vite dev proxy must keep `changeOrigin: false`). Sign-in, sign-up and the sync routes are rate limited.

## Credits

One class costs one credit. Guests get 5 a day, accounts 20 a day. An account whose address is not confirmed yet gets 5, like a guest (see below). The numbers can be changed for a deployment with `SABI_GUEST_CLASSES` and `SABI_ACCOUNT_CLASSES`. The charge happens on the server just before a class starts streaming, and a ledger keeps every change.

**Extra classes for a yes to reports.** When a person says yes to the question about usage and error reports, the app tells the server (`POST /api/account/reports`). The server sets a cookie (`sabi_reports`), and while it is there the daily allowance is 5 classes higher (`SABI_REPORTS_CLASSES`), for a guest and for an account. The first yes also adds the 5 to today's balance at once: one atomic store operation (`thankYou`), which gives it once per wallet, remembered by its ledger line. A no removes the cookie; nothing is taken away that day. The cookie can be forged, and that is accepted: saying yes costs nothing, so there is nothing to gain.

## Where the data lives

- **On a computer** (development, the desktop app's own server): SQLite through `node:sqlite`, one file: `data/sabi.db` (or `SABI_DATA_DIR`). If that folder cannot be written, a temporary file, then memory; both say they do not last (`persistent: false`).
- **On the website**: Cloudflare D1, the database `sabi`. Vercel's disk does not last, so the server reaches D1 through the Worker on the public address (`POST /__sabi/db`, with the key `SABI_CLOUD_KEY`). This is on when `SABI_CLOUD_URL` and `SABI_CLOUD_KEY` are both set. See [infra/cloudflare-proxy](../../infra/cloudflare-proxy/README.md).

Tables: users, sessions, wallets, ledger, classes, prefs, link_codes, mail_codes, mail_sends. Schema changes only ever add. Both stores run the same list of migrations (`MIGRATIONS` in `store.mjs`). The local file counts them in `PRAGMA user_version`; D1 counts them in a small `meta` table. The server makes the D1 tables itself the first time it uses it, once per server instance.

### One step at a time

Every change that first reads and then writes is one store method, and that method is atomic:

| Method | What it does |
|---|---|
| `refreshWallet` | the daily reset: a new day sets the balance to the allowance, with a ledger line |
| `spendCredit` | the daily reset, then one credit for a class. Never below zero, even with two requests at once |
| `putClassIfNewer` | keeps a class only when it is newer than what is there (kept or deleted), and only within 500 classes and 200 MB |
| `tombstoneIfNewer` | deletes a class unless a newer change exists |
| `savePrefsIfNewer` | keeps settings only when newer |
| `deleteUser` | the user and everything that belongs to them |
| `setLinkState`, `consumeLink` | a sign-in code is answered once and used once |
| `useMailCode`, `confirmEmail`, `resetPassword`, `changePassword` | mailed codes, confirming an address, a new password |

How: the local file and D1 run the same SQL (`OPS` in `store.mjs`). The local file runs the statements of one method inside one transaction, without waiting on anything in between, so no other request can step in. D1 gets them as one batch, and a D1 batch is one transaction: all of the statements happen or none. The conditions are in the SQL itself (for example `UPDATE wallets SET balance = balance - 1 WHERE owner = ? AND balance > 0`), so nothing depends on a value read in an earlier call.

Each call to D1 is a trip over the internet, so the common requests are kept short: `GET /api/account/me` and starting a class take at most 2 calls (one to find the session and its user, one for the credits). "Last seen" on a session is written at most once in 10 minutes. Cleanup (ended sessions, old guest wallets, old delete markers, ended codes) runs at most once an hour per server instance, in the background, and no request waits for it.

If D1 cannot be reached, account pages answer `503` with "Accounts are not working right now. Try again in a few minutes." Classes still start: the credit check lets them through.

A class is kept up to 2 MB after compression on a computer, and up to 1.9 MB on the website, because a D1 row holds at most 2,000,000 bytes.

## Confirming an address

Only when the server can send mail (`mail: true` in `/api/account/me`; on the website, mail goes through Cloudflare Email Service).

- Sign-up mails a 6-digit code. Until the code is entered the account gets 5 classes a day, like a guest.
- `POST /api/account/verify` with the code confirms the address. That same day the balance is topped up to 20 once, with the ledger line "Email confirmed". After that, the account gets 20 a day.
- `POST /api/account/verify/send` mails a new code. The new code replaces the old one.
- Without mail, a new account counts as confirmed at once (there is nothing to confirm). Accounts made before this change count as confirmed.

Codes: 6 digits from `crypto.randomInt`, kept only as a hash, valid 15 minutes, dead after 5 wrong tries. At most one mail a minute and 5 an hour to one address (counted in the database, so every server instance sees the same count), and a limit per network.

## Resetting a password

1. `POST /api/account/password/forgot` with the address. The answer is always `{ sent: true }`, and it comes before the server even looks the address up, so nobody can learn whether an address has an account. When it has one, a code is mailed.
2. `POST /api/account/password/reset` with the address, the code and the new password. A wrong code, an ended code and an unknown address all get the same message. On success: the new password is set, every session of the account is signed out, a new session starts on this device, and the address counts as confirmed.

The mails: plain text and a small HTML page with the same words. They say what the code is for, the code, that it lasts 15 minutes, and "If you did not ask for this, you can ignore this email." No images, no tracking. In development, with no mail service, each mail is written to `<data folder>/outbox.jsonl` so a developer can read the code. Logs show an address only as `a***@domain`, and never a code or a password.

## Sync (signed-in accounts)

**Classes.** Each class is stored on the server as compressed JSON with `updatedAt`.

- On sign-in and on start, the client lists the server's classes (metadata only) and plans what to do with a pure function (`syncPlan.ts`): download what is missing or older here, upload what is missing or older there.
- After a class is saved or deleted locally, that one change is pushed.
- The newer change wins. If both sides changed the same class since they last matched, both are kept (this device's becomes "<title> (copy)").
- A delete leaves a marker for 180 days so other devices drop their copy. A newer change elsewhere beats the delete.
- Guest classes join the account at sign-in. A class that came from another account is never uploaded to a different one.
- Caps: 2 MB per class, 500 classes, 200 MB per account.

**Settings.** Everything in the preferences (voice, theme, level, look, way of teaching, the first-time answers) except `aiOn`, which stays per device. The newer change wins, but finished first-time answers always beat unfinished ones, so the questions are never asked again on a second device.

Sync never blocks the page and retries quietly when offline. One line on the Classes and Account pages says where things stand.

## Sign in with your browser (for the desktop app)

1. The desktop app calls `POST /api/account/link/start` and gets a one-time code (128 bits, stored hashed, 10 minutes, one use). It also gets a private cookie that binds the code to this device.
2. It opens `<origin>/#/link/<code>` in the person's normal browser. There the person, already signed in, sees "Sign in to the Sabi app on this computer?" and says yes or no.
3. The desktop app asks `POST /api/account/link/claim` every 2 seconds. On yes, the server starts a **new** session for that device and burns the code.

Someone who only sees the link cannot take the sign-in: the claim needs the device's cookie.

## Tests

`tests/account*.test.ts` (the account and sync tests run on the local file and on D1 through the real Worker with a fake D1, `tests/fakeCloud.ts`), `tests/account-cloud.test.ts`, `tests/account-mail.test.ts`, `tests/account-sync.test.ts`, `tests/sync-plan.test.ts`, `tests/sync-engine.test.ts`, `tests/prefs-sync.test.tsx`; browser tests `e2e/account-api.mjs`, `e2e/account-sync.mjs` (two real browsers), `e2e/account-link.mjs`.
