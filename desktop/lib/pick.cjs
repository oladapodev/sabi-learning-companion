// "What is this?" (APP_CONTRACT.md v4, task.point): the ring window catches ONE click. Pure, tested in
// desktop/tests/pick.test.cjs.
//
// The screen must never stay blocked: the catcher is turned OFF before anything else happens with the click,
// on Esc or a right-click (the page sends { cancel: true }), on Stop, on any error, and after a hard timeout.
// `ring.pick(on, display)` makes the ring window take the mouse (on) or click-through again (off).
const PICK_TIMEOUT_MS = 20000;

function createPicker({ ring, timeoutMs = PICK_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} }) {
  let cur = null;   // { resolve, timer, disp }
  function off() {
    try { ring.pick?.(false); } catch (e) { log('pick off failed', e.message); }
  }
  /** Ends the pick that is running (if any) with this answer. The catcher is OFF before the answer goes out. */
  function end(answer) {
    const c = cur; if (!c) return false;
    cur = null;
    clearTimer(c.timer);
    off();
    c.resolve(answer);
    return true;
  }
  return {
    get active() { return !!cur; },
    get display() { return cur?.disp || null; },
    /** Turns the catcher on. Resolves { x, y } (pixels of the ring window's monitor), { cancel: true } or { timeout: true }. */
    start(disp) {
      end({ cancel: true, why: 'a new pick' });
      return new Promise((resolve) => {
        cur = { resolve, disp, timer: setTimer(() => { log('pick timed out'); end({ timeout: true }); }, timeoutMs) };
        try { ring.pick?.(true, disp); } catch (e) { log('pick on failed', e.message); end({ cancel: true, why: 'error' }); }
      });
    },
    /** From the ring page (ring.picked): a click { x, y } or { cancel: true }. false when no pick was running. */
    picked(p) {
      if (!cur) { off(); return false; }   // a late click: make sure the screen is free
      const x = Number(p?.x), y = Number(p?.y);
      if (p?.cancel || !Number.isFinite(x) || !Number.isFinite(y)) return end({ cancel: true, why: p?.cancel ? 'person' : 'bad point' });
      return end({ x, y });
    },
    cancel(why = 'stop') { const was = end({ cancel: true, why }); if (!was) off(); return was; },
  };
}

module.exports = { createPicker, PICK_TIMEOUT_MS };
