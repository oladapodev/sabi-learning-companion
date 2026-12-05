// What the app shows now, in words the planner can trust, and whether "nothing changed" after a step is fine.
// Pure, tested in desktop/tests/judge.test.cjs.
//
// The Calculator failure this answers (3 Dec 2026, owner's history): the display was empty, the history list
// above it showed "500+400 = 900", the planner was given the display as `textbox ""` with no value, took the
// history for the display, pressed C, saw "nothing changed", and pressed C again. Now: the display is named and
// its emptiness said; history rows are marked as earlier results; "nothing changed" after Clear on an empty
// display is a finished step; and the very same action is never sent twice in a row after it changed nothing.

const CLEAR = /^(c|ac|ce|clear|clear all|clear entry|clear display|reset|delete all)$/i;

/** App knowledge that turns a bare list into named things. Returns a NEW element list (originals untouched). */
function appHints(snap) {
  if (!snap?.ok) return [];
  const els = (snap.elements || []).map((e) => ({ ...e }));
  const app = String(snap.app || '').toLowerCase();
  if (/calculator|kcalc|galculator/.test(app)) {
    // the biggest editable text box with no name is the display
    const boxes = els.filter((e) => e.role === 'textbox' && !e.name && !e.readonly && e.in !== 'list');
    const disp = boxes.sort((a, b) => b.h * b.w - a.h * a.w)[0];
    if (disp) disp.name = 'Display';
    for (const e of els) if (e.in === 'list' && ['label', 'cell', 'option'].includes(e.role)) e.note = 'history: an earlier sum, not the display';
  }
  if (/soffice|libreoffice/.test(app)) return officeHints(els);
  return els;
}

/** One plain line of what Sabi sees now in the app, or null ("The display shows 84", "The display is empty"). */
function seesLine(snap, els = appHints(snap)) {
  if (!snap?.ok) return null;
  const disp = els.find((e) => e.name === 'Display' && e.role === 'textbox');
  if (disp) return disp.value ? `The display shows ${String(disp.value).slice(0, 40)}` : 'The display is empty';
  const alert = els.find((e) => ['alert', 'status'].includes(e.role) && e.name);
  if (alert) return `It says: ${String(alert.name).slice(0, 60)}`;
  const focused = els.find((e) => e.focused && ['textbox', 'combobox', 'spinbutton'].includes(e.role));
  if (focused) return `${focused.name ? `The box "${focused.name}"` : 'The box with the cursor'} ${focused.value ? `has "${String(focused.value).slice(0, 40)}"` : 'is empty'}`;
  const title = snap.title ? String(snap.title).slice(0, 60) : '';
  return title ? `The ${snap.popup ? 'window' : 'app'} "${title}" is open` : null;
}

// LibreOffice names some boxes only through a wrapper ("Please press enter to go into child control for more
// operations") and leaves the box itself without a name. Give the box the name a person sees, drop the wrapper.
const WRAPPER = /^please press enter to go into child control/i;
const ADDRESS = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}(:\$?[A-Z]{1,3}\$?[1-9]\d{0,6})?$/;
const within = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
function officeHints(els) {
  const drop = new Set();
  for (const w of els.filter((e) => e.role === 'button' && (WRAPPER.test(e.name || '') || ['Font Name', 'Font Size'].includes(e.name)))) {
    const box = els.find((e) => e !== w && e.role === 'textbox' && !e.name && within(e, w));
    if (box) {
      box.name = ADDRESS.test(String(box.value || '')) ? 'Name Box' : WRAPPER.test(w.name) ? 'Box' : w.name;
      if (box.name === 'Name Box') box.desc = 'shows the address of the cell with the cursor';
      drop.add(w);
    } else if (WRAPPER.test(w.name || '') && w.w > 300) {
      w.name = 'Input line'; w.role = 'textbox'; w.desc = 'shows and edits what is in the cell with the cursor'; delete w.actions;
    }
  }
  return els.filter((e) => !drop.has(e));
}

const isEmptyValue = (v) => v == null || /^\s*(0|0\.0*)?\s*$/.test(String(v));

/**
 * After a step that changed nothing: was "nothing" the right outcome? Returns a plain reason or null.
 * Steps that may leave things as they are: clearing what is already clear, selecting what is selected, focusing,
 * scrolling at the end, setting a toggle to the state it is already in, typing text that is already there,
 * Escape with nothing open.
 */
function mayLeaveUnchanged(action, el, snap, els = appHints(snap)) {
  if (!action) return null;
  const same = el ? els.find((e) => e.id === el.id) || el : null;
  if (action.type === 'click' && same) {
    if (CLEAR.test(String(same.name || '').trim()) || /^clear\b/i.test(String(same.desc || ''))) {
      const boxes = els.filter((e) => ['textbox', 'spinbutton'].includes(e.role) && e.in !== 'list');
      if (!boxes.length || boxes.every((b) => isEmptyValue(b.value))) return 'it was already clear';
    }
    if (same.selected) return 'it was already selected';
    if (same.focused && ['textbox', 'combobox', 'spinbutton'].includes(same.role)) return 'it already had the cursor';
    if (['checkbox', 'radio', 'switch'].includes(same.role) && action.expect?.value?.equals && same.value === action.expect.value.equals) return 'it was already in that state';
    if (same.role === 'radio' && same.value === 'checked') return 'it was already chosen';
  }
  if (action.type === 'scroll') return `it is already at the ${action.direction === 'up' ? 'top' : 'end'}`;
  if (action.type === 'type' && same && String(same.value ?? '') === String(action.text ?? '')) return 'the text was already there';
  if (action.type === 'key' && action.key === 'Escape' && !snap?.popup) return 'there was nothing to close';
  return null;
}

/** The same action on the same thing (by name, so a fresh list with new ids still counts). */
function actionKey(action, el) {
  if (!action) return '';
  const who = el ? `${el.role}:${el.name}` : action.where || action.target || '';
  return JSON.stringify([action.type, who, action.text ?? null, action.key ?? null, action.direction ?? null, action.app ?? null, action.url ?? null]);
}

module.exports = { appHints, seesLine, mayLeaveUnchanged, actionKey, isEmptyValue, CLEAR };
