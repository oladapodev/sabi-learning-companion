// Reads and presses things inside Sabi's own browser through the Chrome DevTools Protocol.
// How the page is read (see docs/design/COMPUTER_HELPER_REPORT.md, proof 1): one DOM scan script, run in an
// isolated world so the page cannot see or change it. It returns every visible pressable thing with its
// role, name, value and rectangle in one call, and walks into same-origin frames. The accessibility tree
// (Accessibility.getFullAXTree) gives better names but no rectangles; asking for a box per node costs one
// round trip each, so it is only used as a fallback name source, never for positions.
// Presses are real input events sent by the browser (Input.dispatch*), so the person's mouse is untouched.

const SCAN = String.raw`(() => {
  const MAX = 400;
  const SEL = 'a[href],button,input,select,textarea,summary,[role],[contenteditable=""],[contenteditable="true"],[tabindex],[onclick],h1,h2,h3,label,[aria-live],[role=status],[role=alert]';
  const ROLE = { A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button', H1: 'heading', H2: 'heading', H3: 'heading', LABEL: 'label' };
  const KEEP = new Set(['link','button','checkbox','radio','tab','menuitem','menuitemcheckbox','menuitemradio','switch','option','combobox','textbox','searchbox','slider','spinbutton','listbox','heading','status','alert','password','payment']);
  const PAY = /^cc-(number|csc|exp|exp-month|exp-year)$/;
  const clean = (s, n = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const out = []; const els = [];
  function roleOf(el) {
    const r = (el.getAttribute('role') || '').split(' ')[0];
    if (el.tagName === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'hidden') return null;
      if (t === 'password') return 'password';
      if (PAY.test(el.getAttribute('autocomplete') || '')) return 'payment';
      if (['button','submit','reset','image'].includes(t)) return 'button';
      if (t === 'checkbox') return 'checkbox'; if (t === 'radio') return 'radio'; if (t === 'range') return 'slider';
      if (t === 'number') return 'spinbutton'; if (t === 'search') return 'searchbox';
      return 'textbox';
    }
    if (r) return r;
    if (el.isContentEditable) return 'textbox';
    if (ROLE[el.tagName]) return el.tagName === 'A' && !el.hasAttribute('href') ? null : ROLE[el.tagName];
    if (el.hasAttribute('onclick') || el.tabIndex >= 0) return 'button';
    return null;
  }
  function nameOf(el, doc) {
    const by = el.getAttribute('aria-labelledby');
    if (by) { const t = by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent || '').join(' '); if (clean(t)) return clean(t); }
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    if (el.labels && el.labels.length) { const t = clean([...el.labels].map((l) => l.innerText || l.textContent).join(' ')); if (t) return t; }
    if (el.tagName === 'INPUT' && ['button','submit','reset'].includes(el.type)) return clean(el.value || el.type);
    if (el.tagName === 'IMG' || el.tagName === 'INPUT') { const t = el.getAttribute('alt') || el.getAttribute('placeholder') || el.getAttribute('title'); if (t) return clean(t); }
    if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA') {
      const t = clean(el.innerText || el.textContent); if (t) return t;
      const img = el.querySelector('img[alt],svg[aria-label]'); if (img) return clean(img.getAttribute('alt') || img.getAttribute('aria-label'));
    }
    return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '');
  }
  function valueOf(el, role) {
    if (role === 'password' || role === 'payment') return el.value ? 'filled' : 'empty'; // never the content
    if (el.tagName === 'SELECT') return clean(el.selectedOptions[0]?.textContent || '');
    if (role === 'checkbox' || role === 'radio' || role === 'switch') return (el.checked ?? el.getAttribute('aria-checked') === 'true') ? 'checked' : 'not checked';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return clean(el.value, 120) || undefined;
    if (el.isContentEditable) return clean(el.innerText, 120) || undefined;
    return undefined;
  }
  function walk(doc, ox, oy, depth) {
    const vw = doc.defaultView.innerWidth, vh = doc.defaultView.innerHeight;
    const active = doc.activeElement;
    for (const el of doc.querySelectorAll(SEL)) {
      if (out.length >= MAX) return;
      const role = roleOf(el);
      if (!role || !KEEP.has(role)) continue;
      if (role === 'label' ) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.bottom < -vh || r.top > vh * 3) continue;
      const name = nameOf(el, doc);
      if (!name && role === 'heading') continue;
      const item = { id: 'b' + els.length, role, name, x: Math.round(r.left + ox), y: Math.round(r.top + oy), w: Math.round(r.width), h: Math.round(r.height) };
      const v = valueOf(el, role); if (v !== undefined) item.value = v;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') item.enabled = false;
      if (el === active) item.focused = true;
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) item.offscreen = true;
      else {
        // inside the window but clipped by a scrolling box (or under something): the brain must scroll to reach it
        const hit = doc.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), Math.min(vh - 1, Math.max(0, r.top + r.height / 2)));
        if (hit && !(hit === el || el.contains(hit) || (el.labels && [...el.labels].some((l) => l.contains(hit))))) item.offscreen = true;
      }
      els.push(el); out.push(item);
    }
    if (depth > 3) return;
    for (const f of doc.querySelectorAll('iframe,frame')) {
      let inner = null; try { inner = f.contentDocument; } catch { inner = null; }
      const r = f.getBoundingClientRect();
      if (!inner) {
        if (r.width > 20 && r.height > 20) out.push({ id: 'b' + els.length, role: 'frame', name: clean(f.title || 'A part of the page Sabi cannot read'), x: Math.round(r.left + ox), y: Math.round(r.top + oy), w: Math.round(r.width), h: Math.round(r.height), enabled: false }), els.push(f);
        continue;
      }
      walk(inner, ox + r.left + f.clientLeft, oy + r.top + f.clientTop, depth + 1);
    }
  }
  walk(document, 0, 0, 0);
  globalThis.__sabiEls = els;
  return { title: document.title, url: location.href, vw: innerWidth, vh: innerHeight, scrollY: Math.round(scrollY), docH: document.documentElement.scrollHeight, elements: out };
})()`;

// Finds element i again, scrolls it into view if needed, and checks that nothing covers its centre.
const LOCATE = String.raw`((i) => {
  const el = (globalThis.__sabiEls || [])[i];
  if (!el || !el.isConnected) return { error: 'stale' };
  const frames = []; let w = el.ownerDocument.defaultView;
  while (w && w !== w.parent) { frames.unshift(w.frameElement); w = w.parent; }
  let r = el.getBoundingClientRect(); const view = el.ownerDocument.defaultView;
  if (r.top < 0 || r.bottom > view.innerHeight || r.left < 0 || r.right > view.innerWidth) { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); r = el.getBoundingClientRect(); }
  // the point is ours only if it lands on the element itself, something inside it, or its label (not on a parent)
  const owns = (hit) => !!hit && (el === hit || el.contains(hit) || (el.labels && [...el.labels].some((l) => l.contains(hit))));
  let px = r.left + r.width / 2, py = r.top + r.height / 2;
  // clipped inside a scrolling box: bring it into view there too
  if (!owns(el.ownerDocument.elementFromPoint(px, py))) { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); r = el.getBoundingClientRect(); px = r.left + r.width / 2; py = r.top + r.height / 2; }
  const covered = !owns(el.ownerDocument.elementFromPoint(px, py));
  let ox = 0, oy = 0;
  for (const f of frames) { const fr = f.getBoundingClientRect(); ox += fr.left + f.clientLeft; oy += fr.top + f.clientTop; }
  const type = (el.getAttribute('type') || '').toLowerCase();
  return { x: px + ox, y: py + oy, rect: { x: r.left + ox, y: r.top + oy, w: r.width, h: r.height }, covered, password: type === 'password', tag: el.tagName, editable: el.isContentEditable || ['INPUT','TEXTAREA'].includes(el.tagName), hasValue: !!(el.value || (el.isContentEditable && el.innerText.trim())), select: el.tagName === 'SELECT' };
})`;

const SELECT_OPTION = String.raw`((i, text) => {
  const el = (globalThis.__sabiEls || [])[i];
  if (!el || el.tagName !== 'SELECT') return false;
  const want = String(text).toLowerCase().trim();
  const opt = [...el.options].find((o) => o.textContent.trim().toLowerCase() === want) || [...el.options].find((o) => o.textContent.toLowerCase().includes(want));
  if (!opt) return false;
  el.value = opt.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})`;

const KEYS = {
  Enter: { code: 'Enter', vk: 13, text: '\r' }, Tab: { code: 'Tab', vk: 9 }, Escape: { code: 'Escape', vk: 27 }, Backspace: { code: 'Backspace', vk: 8 },
  Delete: { code: 'Delete', vk: 46 }, ArrowDown: { code: 'ArrowDown', vk: 40 }, ArrowUp: { code: 'ArrowUp', vk: 38 }, ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 }, PageDown: { code: 'PageDown', vk: 34 }, PageUp: { code: 'PageUp', vk: 33 }, Home: { code: 'Home', vk: 36 }, End: { code: 'End', vk: 35 }, Space: { code: 'Space', vk: 32, text: ' ' },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wraps one webContents. All methods are async and never touch the real mouse or keyboard. */
function createPage(wc) {
  const dbg = wc.debugger;
  let world = null; // { frameId, contextId }
  async function attach() {
    // A view that has never loaded has no renderer yet, and Page.enable would wait for one forever.
    if (!wc.getURL()) await wc.loadURL('about:blank');
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Page.enable');
    await dbg.sendCommand('Runtime.enable');
  }
  dbg.on('message', (_e, method) => { if (method === 'Runtime.executionContextsCleared' || method === 'Page.frameNavigated') world = null; });
  async function ctx() {
    if (world) return world.contextId;
    const { frameTree } = await dbg.sendCommand('Page.getFrameTree');
    const { executionContextId } = await dbg.sendCommand('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'sabi-reader', grantUniveralAccess: true });
    world = { frameId: frameTree.frame.id, contextId: executionContextId };
    return executionContextId;
  }
  async function evaluate(expression) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await dbg.sendCommand('Runtime.evaluate', { expression, contextId: await ctx(), returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'script error');
        return r.result.value;
      } catch (e) { if (attempt || !/context|Cannot find/i.test(String(e.message))) throw e; world = null; }
    }
  }
  async function snapshot() {
    const t0 = performance.now();
    const s = await evaluate(SCAN);
    s.ms = Math.round(performance.now() - t0);
    return s;
  }
  const index = (id) => { const m = /^b(\d+)$/.exec(String(id)); if (!m) throw new Error('unknown target'); return Number(m[1]); };
  async function locate(id) { return evaluate(`${LOCATE}(${index(id)})`); }
  async function mouse(type, x, y, extra = {}) { await dbg.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'mouse', ...extra }); }
  async function click(id) {
    const at = await locate(id);
    if (at.error) return { ok: false, error: at.error };
    if (at.covered) return { ok: false, error: 'covered', at };
    await mouse('mouseMoved', at.x, at.y, { button: 'none' });
    await mouse('mousePressed', at.x, at.y);
    await mouse('mouseReleased', at.x, at.y);
    return { ok: true, at };
  }
  async function key(name, modifiers = 0) {
    const k = KEYS[name] || (name.length === 1 ? { code: 'Key' + name.toUpperCase(), vk: name.toUpperCase().charCodeAt(0), text: name } : null);
    if (!k) return { ok: false, error: 'unknown key' };
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: k.text && !modifiers ? 'keyDown' : 'rawKeyDown', key: name === 'Space' ? ' ' : name, code: k.code, windowsVirtualKeyCode: k.vk, text: modifiers ? undefined : k.text, modifiers });
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: name === 'Space' ? ' ' : name, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
    return { ok: true };
  }
  /** Types text one character at a time. `delay` is ms per character; `shouldStop` is checked between characters. */
  async function type(id, text, { delay = 0, shouldStop = () => false, onChar } = {}) {
    const at = await locate(id);
    if (at.error) return { ok: false, error: at.error };
    if (at.password) return { ok: false, error: 'password' };
    if (at.select) { const ok = await evaluate(`${SELECT_OPTION}(${index(id)}, ${JSON.stringify(String(text))})`); return ok ? { ok: true, at } : { ok: false, error: 'no such choice', at }; }
    if (at.covered) return { ok: false, error: 'covered', at };
    await mouse('mouseMoved', at.x, at.y, { button: 'none' });
    await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y);
    if (at.hasValue) { await key('a', process.platform === 'darwin' ? 4 : 2); await key('Backspace'); }
    for (const ch of String(text)) {
      if (shouldStop()) return { ok: false, error: 'stopped', at };
      await dbg.sendCommand('Input.insertText', { text: ch });
      onChar?.(ch);
      if (delay) await sleep(delay);
    }
    return { ok: true, at };
  }
  async function scroll(direction = 'down') {
    const { vw, vh } = await evaluate('({ vw: innerWidth, vh: innerHeight })');
    const dy = direction === 'up' ? -Math.round(vh * 0.7) : Math.round(vh * 0.7);
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(vw / 2), y: Math.round(vh / 2), deltaX: 0, deltaY: dy });
    await sleep(120);
    return { ok: true };
  }
  async function axTreeTiming() {
    const t0 = performance.now();
    await dbg.sendCommand('Accessibility.enable');
    const { nodes } = await dbg.sendCommand('Accessibility.getFullAXTree');
    const t1 = performance.now();
    const pressable = nodes.filter((n) => !n.ignored && ['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox'].includes(n.role?.value));
    // one box per node: the cost that makes the AX tree slow for positions
    let boxes = 0;
    for (const n of pressable) { if (!n.backendDOMNodeId) continue; try { await dbg.sendCommand('DOM.getBoxModel', { backendNodeId: n.backendDOMNodeId }); boxes++; } catch { /* not rendered */ } }
    await dbg.sendCommand('Accessibility.disable');
    return { treeMs: Math.round(t1 - t0), withBoxesMs: Math.round(performance.now() - t0), nodes: nodes.length, pressable: pressable.length, boxes };
  }
  return { attach, snapshot, locate, click, type, key, scroll, evaluate, axTreeTiming, detach: () => { try { dbg.detach(); } catch { /* gone */ } } };
}

module.exports = { createPage, SCAN };
