// Client for accounts, sessions and credits. The server side is server/accounts.mjs.
// Every call resolves to { ok: true, ...data } or { ok: false, error } with a plain-English error. It never throws.
/** verified: the email address was confirmed with a code. Until then the account gets the guest's classes a day. */
export interface AccountUser { id: string; name: string; email: string; createdAt: number; verified?: boolean }
export interface Credits { balance: number; dailyAllowance: number; resetsAt: number; guest: boolean }
export interface LoginSession { id: string; current: boolean; device: string; createdAt: number; lastSeenAt: number }
export interface LedgerEntry { id: string; at: number; change: number; reason: string; balance: number }
/** persistent is false when the server cannot keep accounts (temporary disk or memory); the UI should say so plainly. */
export interface Me { user: AccountUser | null; credits: Credits; persistent: boolean; /** this server can send email (codes to confirm an address and to reset a password) */ mail?: boolean;
  /** extra classes a day for saying yes to usage and error reports */ reportsBonus?: number; /** what a yes links to the reports of a signed-in person: the account id only, or also the name and email */ reportsIdentity?: 'id' | 'email' }
/** Body of the 402 answer from POST /api/explore when a learner has no classes left today. */
export interface OutOfCredits { error: string; credits: Credits }
/** A class as the account keeps it: the list holds only these fields, never the class itself. */
export interface RemoteClass { id: string; title: string; lessonId: string; field: string | null; createdAt: number; updatedAt: number; deletedAt: number | null; size: number }
/** Answer of POST /link/claim while the desktop app waits for a yes in the browser. */
export type LinkClaim = { state: 'pending'; expiresAt: number } | { state: 'expired' } | { state: 'refused' } | ({ state: 'approved' } & Me);
type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

async function call<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
  try {
    // Every non-GET request is JSON: the server refuses anything else as a cross-site request.
    const write = method !== 'GET';
    const res = await fetch(`/api/account${path}`, { method, credentials: 'same-origin', headers: write ? { 'content-type': 'application/json' } : undefined, body: write ? JSON.stringify(body ?? {}) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.' };
    return { ok: true, ...(data as T) };
  } catch { return { ok: false, error: 'Sabi could not reach the server. Check your connection and try again.' }; }
}

export const account = {
  me: () => call<Me>('GET', '/me'),
  signUp: (name: string, email: string, password: string) => call<Me>('POST', '/signup', { name, email, password }),
  signIn: (email: string, password: string) => call<Me>('POST', '/login', { email, password }),
  signOut: () => call<{ signedOut: boolean }>('POST', '/logout'),
  /** The answer to the question about usage and error reports. Yes adds classes a day (`bonus`). */
  reports: (on: boolean) => call<{ on: boolean; bonus: number; credits: Credits }>('POST', '/reports', { on }),
  /** Email codes. verifySend: send a new code to the signed-in person. forgotPassword always answers the same, so it never says whether an address has an account. */
  verifySend: () => call<{ sent: boolean; waitSeconds: number }>('POST', '/verify/send'),
  verify: (code: string) => call<{ user: AccountUser; credits: Credits }>('POST', '/verify', { code }),
  forgotPassword: (email: string) => call<{ sent: boolean }>('POST', '/password/forgot', { email }),
  resetPassword: (email: string, code: string, password: string) => call<{ user: AccountUser; credits: Credits }>('POST', '/password/reset', { email, code, password }),
  updateProfile: (name: string) => call<{ user: AccountUser }>('POST', '/profile', { name }),
  /** Signs out every other session; signedOutOthers is how many. */
  changePassword: (current: string, next: string) => call<{ signedOutOthers: number }>('POST', '/password', { current, next }),
  sessions: () => call<{ sessions: LoginSession[] }>('GET', '/sessions'),
  revokeSession: (id: string) => call<{ signedOut: number; current: boolean }>('DELETE', `/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => call<{ signedOut: number }>('POST', '/sessions/revoke-others'),
  credits: () => call<{ credits: Credits; ledger: LedgerEntry[]; signedIn: boolean }>('GET', '/credits'),
  deleteAccount: (password: string) => call<{ deleted: boolean }>('DELETE', '', { password }),

  // Classes and settings kept with the account (src/lib/sync.ts uses these). Signed-in only.
  /** Classes changed at or after `since` (server time), with deleted ones marked by deletedAt. */
  classes: (since = 0) => call<{ classes: RemoteClass[]; serverTime: number; count: number; maxCount: number }>('GET', `/classes${since ? `?since=${since}` : ''}`),
  getClass: <S>(id: string) => call<{ class: S | null; updatedAt: number; deletedAt: number | null }>('GET', `/classes/${encodeURIComponent(id)}`),
  /** applied is false when the account already has this version or a newer one (then updatedAt/deletedAt say which). */
  putClass: <S extends { id: string }>(session: S) => call<{ applied: boolean; updatedAt: number; deletedAt: number | null }>('PUT', `/classes/${encodeURIComponent(session.id)}`, { session }),
  deleteClass: (id: string, deletedAt: number) => call<{ deleted: boolean; updatedAt?: number; deletedAt?: number }>('DELETE', `/classes/${encodeURIComponent(id)}`, { deletedAt }),
  prefs: <P>() => call<{ prefs: P | null; updatedAt: number }>('GET', '/prefs'),
  putPrefs: <P>(prefs: P, updatedAt: number) => call<{ applied: boolean; prefs: P | null; updatedAt: number }>('PUT', '/prefs', { prefs, updatedAt }),

  // Sign in with your browser (desktop app). start and claim need no session; info/approve/refuse do.
  linkStart: () => call<{ code: string; url: string; expiresAt: number }>('POST', '/link/start'),
  linkClaim: (code: string) => call<LinkClaim>('POST', '/link/claim', { code }),
  linkInfo: (code: string) => call<{ state: 'pending' | 'approved' | 'refused'; device: string; expiresAt: number }>('POST', '/link/info', { code }),
  linkApprove: (code: string) => call<{ state: 'approved'; device: string }>('POST', '/link/approve', { code }),
  linkRefuse: (code: string) => call<{ state: 'refused'; device: string }>('POST', '/link/refuse', { code }),
};
