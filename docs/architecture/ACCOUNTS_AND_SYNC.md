# Accounts and sync

Code: `server/accounts.mjs`, `server/accountSync.mjs`, `server/store.mjs`; client in `src/lib/account.ts`, `src/lib/sync.ts`, `src/lib/syncPlan.ts`, `src/app/useAccount.tsx`, `src/app/usePrefsSync.ts`.

## Guests and accounts

- A **guest** needs no sign-up. A guest cookie (`sabi_gid`) holds their daily credits. Their classes stay on the device.
- An **account** has an email, a name and a password (scrypt). Signing in sets an httpOnly session cookie (`sabi_sid`). Every device is its own session and can be signed out from the Sessions page.

Writes need JSON and a same-origin request (the CSRF check compares the Origin with the Host; this is why the Vite dev proxy must keep `changeOrigin: false`). Sign-in, sign-up and the sync routes are rate limited.

## Credits

One class costs one credit. Guests get 5 a day, accounts 20 a day. The numbers can be changed for a deployment with `SABI_GUEST_CLASSES` and `SABI_ACCOUNT_CLASSES`. The charge happens on the server just before a class starts streaming, and a ledger keeps every change.

## Storage

SQLite through `node:sqlite`, one file: `data/sabi.db` (or `SABI_DATA_DIR`). Tables: users, sessions, wallets, ledger, classes, prefs, links. Schema changes only ever add.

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

`tests/account*.test.ts`, `tests/account-sync.test.ts`, `tests/sync-plan.test.ts`, `tests/sync-engine.test.ts`, `tests/prefs-sync.test.tsx`; browser tests `e2e/account-api.mjs`, `e2e/account-sync.mjs` (two real browsers), `e2e/account-link.mjs`.
