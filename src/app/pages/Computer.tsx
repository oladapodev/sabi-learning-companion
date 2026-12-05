import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { setTelemetry, telemetryOn, track } from '../../lib/telemetry';
import { flushSync } from 'react-dom';
import { AppWindow, ArrowLeft, ArrowRight, ArrowUpRight, Check, Crosshair, FileText, FolderSearch, GraduationCap, Minimize2, Square, X } from 'lucide-react';
import type { Prefs } from '../../App';
import { AskBox } from '../AskBox';
import { Sabi, type PersonaState } from '../Sabi';
import { lookOf } from '../VoiceSettings';
import { KIND, MODES, PERMS, clock, running, useDesktop, type HelperSettings, type HistoryItem, type Step, type Task } from '../../lib/desktop';
import '../computer.css';

interface Found { id: string; name: string; profiles: Array<{ id: string; name: string }> }
type Tab = 'do' | 'history' | 'browser' | 'settings';
const TABS: Array<[Tab, string]> = [['do', 'Do'], ['history', 'History'], ['browser', "Sabi's browser"], ['settings', 'Settings']];
/** Starters as colour tiles, like the fields on the Learn page. Each fills the ask box with something real to try. */
const STARTS = [
  { name: 'Learn an app', field: 'computer', icon: GraduationCap, text: 'Teach me how to use LibreOffice Calc to do sums' },
  { name: 'Open an app', field: 'maths', icon: AppWindow, text: 'Open Calculator and work out 12 times 7' },
  { name: 'Write something', field: 'business', icon: FileText, text: 'Open Text Editor and write a shopping list' },
  { name: 'Find a file', field: 'science', icon: FolderSearch, text: 'Open Files and make a folder called test' },
] as const;
const COLORS = ['yellow', 'blue', 'green', 'red', 'violet', 'pink', 'cyan', 'orange'];
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
export const faceOf = (t: Task | null): PersonaState => (!t ? 'idle' : t.status === 'asking' ? 'yourTurn' : t.status === 'acting' ? 'pointing' : t.status === 'done' ? 'celebrate' : t.status === 'error' ? 'oops' : running(t) ? 'thinking' : 'idle');

function Steps({ steps, from = 0 }: { steps: Step[]; from?: number }) {
  return <ol className="cp-steps">{steps.map((s, i) => <li key={s.n} className={`${s.status} ${i >= from ? 'new' : ''}`}>
    <i className={`cp-dot ${s.status === 'done' ? 'ok' : s.status}`} aria-hidden />
    <div><b>{s.say}</b>{s.kind && s.kind !== 'ask' && <span>{KIND[s.kind] ?? s.kind}{s.target ? ` · ${s.target}` : ''}{s.saw === 'picture' ? ' · looked at a picture of the app' : ''}</span>}</div>
    <time>{s.ms != null ? `${(s.ms / 1000).toFixed(1)} s` : ''}</time>
  </li>)}</ol>;
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button type="button" className="cp-toggle" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}
/** A choice of a few words. The dark thumb slides to the chosen one. */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => { const el = box.current?.querySelector<HTMLElement>('[aria-checked="true"]'); setThumb(el ? { x: el.offsetLeft, w: el.offsetWidth } : null); };
    measure(); void document.fonts?.ready.then(measure);
  }, [value, options.length]);
  return <div ref={box} className="ui-seg cp-seg" role="radiogroup" aria-label={label}>
    {thumb && <i className="cp-thumb" style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }} aria-hidden />}
    {options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{name}</button>)}
  </div>;
}
function Row({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return <div className="cp-row"><div><b>{title}</b>{sub && <span>{sub}</span>}</div>{children}</div>;
}

/** The computer page of the desktop app: tell Sabi what to do on this computer, watch it, stop it. */
export function ComputerPage({ prefs }: { prefs: Prefs }) {
  const d = useDesktop();
  const S = d.state;
  const [tab, setTab] = useState<Tab>('do');
  const [text, setText] = useState('');
  const [open, setOpen] = useState<HistoryItem | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [pick, setPick] = useState<{ browser: string; profile: string } | null>(null);
  const [note, setNote] = useState('');
  const [answer, setAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const [, tick] = useState(0);
  const seen = useRef({ id: '', n: 0 });
  const askRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const [line, setLine] = useState<{ x: number; w: number } | null>(null);
  const [peek, setPeek] = useState(false);
  /** The task as soon as the person sends it, before the engine answers, so the page can change at once. */
  const [pending, setPending] = useState<Task | null>(null);
  const t = S?.task ?? pending, live = running(t);
  useEffect(() => { if (S?.task) setPending(null); }, [S?.task?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The line under the open tab slides to it.
  useLayoutEffect(() => {
    const measure = () => { const el = tabsRef.current?.querySelector<HTMLElement>('[aria-current="page"]'); setLine(el ? { x: el.offsetLeft, w: el.offsetWidth } : null); };
    measure(); void document.fonts?.ready.then(measure);
  }, [tab, !!S, !!t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!live) return; const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, [live]);
  if (!d.on) return <div className="ax-page"><h1 className="ax-hero-h">This page is for the Sabi desktop app.</h1><p className="ax-p">Open Sabi on your computer to let it help you there.</p></div>;
  if (!S) return <div className="ax-page" aria-busy="true" />;

  const set = (patch: Partial<HelperSettings> | { browserOn: boolean }) => void d.call('settings.set', patch);
  const start = (q: string) => {
    const v = q.trim(); if (!v) return;
    const go = () => { setText(''); setTab('do'); setPending({ id: 'pending', text: v, mode: S.settings.mode, app: null, status: 'starting', steps: [], question: null, error: null, startedAt: Date.now(), endedAt: null }); };
    // The ask box travels up and becomes the heading of the task.
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(go)); else go();
    track('computer_task_sent', { mode: S.settings.mode, from: 'page' });
    void d.call('task.start', { text: v, mode: S.settings.mode }).then((r) => { if (!r) setPending(null); });
  };
  const mode = MODES.find((m) => m.id === S.settings.mode) ?? MODES[0];
  const need = (Object.entries(S.perms) as Array<['see' | 'control' | 'point', string]>).filter(([k, v]) => v === 'needed' && (k !== 'control' || S.settings.mode !== 'show'));
  const from = t && seen.current.id === t.id ? seen.current.n : 0;
  if (t) seen.current = { id: t.id, n: t.steps.length };
  return (
    <div className="home ax-learn cp" data-field="computer">
      {!(tab === 'do' && t) && <nav className="cp-tabs" aria-label="Computer" ref={tabsRef}>
        {line && <i className="cp-tabline" style={{ transform: `translateX(${line.x}px)`, width: line.w }} aria-hidden />}
        {TABS.map(([id, name]) => <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setOpen(null); }}>{name}</button>)}
        <span />
        <button type="button" className="cp-small" onClick={() => void d.call('window.shape', { shape: 'bar' })}><Minimize2 size={15} aria-hidden /> Small bar</button>
      </nav>}
      {d.error && <p className="cp-note bad" role="alert">{d.error}</p>}

      {tab === 'do' && !t && <>
        <section className="ax-hero" aria-labelledby="cp-h">
          <div className="ax-hero-sabi"><span className="ax-hero-disc" aria-hidden /><Sabi state={text ? 'listening' : peek ? 'curious' : 'idle'} look={lookOf(prefs)} size={220} /></div>
          <div className="ax-hero-main">
            <h1 id="cp-h" className="ax-hero-h">What should I do on this <span className="ax-key">computer</span>?</h1>
            <div ref={askRef} className="ax-hero-ask"><AskBox id="cp-ask" label="What should Sabi do on this computer" sendLabel="Start" placeholder="Tell me in your own words" value={text} onChange={setText} onAsk={start} /></div>
          </div>
        </section>
        {need.length > 0 && <section className="cp-needs" aria-labelledby="cp-needs-h">
          <div>
            <h2 id="cp-needs-h">Sabi needs your <span>yes</span> first.</h2>
            <ul>{need.map(([k]) => <li key={k}><b>{PERMS[k][0]}.</b> {PERMS[k][1]}</li>)}</ul>
            <p>Your computer asks you once. This window moves out of the way so you can answer.</p>
          </div>
          <button type="button" className="ui-btn lg ax-dark" disabled={asking} onClick={async () => { setAsking(true); for (const [k] of need) await d.call('perm.ask', { kind: k }); setAsking(false); }}>{asking ? 'Waiting for your answer' : 'Allow'}</button>
        </section>}
        <section className="cp-how" aria-label="How Sabi helps">
          <Seg label="How Sabi helps" value={S.settings.mode} options={MODES.map((m) => [m.id, m.name])} onChange={(v) => set({ mode: v })} />
          <p>{mode.line}</p>
        </section>
        <section className="ax-fields" aria-label="Things to try">
          <div className="ax-tiles cp-starts" role="group" aria-label="Things to try">
            {STARTS.map((x, i) => <button key={x.name} type="button" className="ax-tile" data-field={x.field} style={{ '--i': i } as React.CSSProperties} onPointerEnter={() => setPeek(true)} onPointerLeave={() => setPeek(false)} onClick={() => { setText(x.text); askRef.current?.querySelector('input')?.focus(); }}><x.icon size={34} strokeWidth={2} aria-hidden /><span>{x.name}</span></button>)}
          </div>
        </section>
        {S.history.length > 0 && <section className="ax-block" aria-label="What Sabi did">
          <div className="ax-block-head"><h2>What Sabi did</h2><button type="button" className="cp-link" onClick={() => setTab('history')}>All {S.history.length} <ArrowUpRight size={15} aria-hidden /></button></div>
          <ul className="cp-list">{S.history.slice(0, 3).map((h) => <li key={h.id}><button type="button" onClick={() => start(h.text)} title="Do it again"><i className={`cp-dot ${h.result === 'done' ? 'ok' : 'failed'}`} aria-hidden /><b>{h.text}</b><span>{[h.app, ago(h.when)].filter(Boolean).join(' · ')}</span></button></li>)}</ul>
        </section>}
      </>}

      {tab === 'do' && t && <section className="cp-live" aria-live="polite" data-status={t.status}>
        <div className="cp-live-head">
          <Sabi state={faceOf(t)} look={lookOf(prefs)} size={84} />
          <div><p className="cp-kicker">{[t.app ? `In ${t.app}` : MODES.find((m) => m.id === t.mode)?.name, live ? ({ starting: 'Getting ready', looking: 'Looking at the screen', thinking: 'Thinking', acting: 'Working', asking: 'Waiting for you', waiting: 'Waiting for you' } as Record<string, string>)[t.status] : ''].filter(Boolean).join(' · ')}</p>
            <h1>{t.lesson?.title || t.text}</h1></div>
        </div>
        {t.lesson && <LessonView t={t} live={live} call={d.call} />}
        {t.lesson ? null : t.steps.length > 0 ? <Steps steps={t.steps} from={from} /> : live && <p className="ax-p">Sabi is looking at the app.</p>}
        {live && t.sees && <p className="cp-sees"><b>Sabi sees</b> {t.sees}</p>}
        {t.question && <div className="cp-question" role="alertdialog" aria-label="Sabi asks">
          <p>{t.question.text}</p>
          {t.question.kind === 'text'
            ? <form onSubmit={(e) => { e.preventDefault(); if (answer.trim()) { void d.call('task.answer', { yes: true, text: answer.trim() }); setAnswer(''); } }}><input className="cp-field" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Type your answer" maxLength={200} autoFocus /><button type="submit" className="ui-btn ax-dark">Send</button><button type="button" className="ui-btn ax-ghost" onClick={() => void d.call('task.answer', { yes: false })}>Skip</button></form>
            : <div><button type="button" className="ui-btn ax-dark" onClick={() => void d.call('task.answer', { yes: true })}>Yes, do it</button><button type="button" className="ui-btn ax-ghost" onClick={() => void d.call('task.answer', { yes: false })}>No</button></div>}
        </div>}
        {live && !t.lesson && !t.question && t.status === 'waiting' && (t.mode === 'step'
          ? <div className="cp-acts"><button type="button" className="ui-btn primary" onClick={() => void d.call('task.ok')}>OK, do it</button><button type="button" className="ui-btn" onClick={() => void d.call('task.skip')}>Skip</button></div>
          : t.mode === 'show' ? <div className="cp-acts"><button type="button" className="ui-btn primary" onClick={() => void d.call('task.did')}>I did it</button><button type="button" className="ui-btn" onClick={() => void d.call('task.again')}>Show me again</button></div> : null)}
        {live ? <div className="cp-foot"><button type="button" className="cp-stop" onClick={() => void d.call('task.stop')}><Square size={14} fill="currentColor" aria-hidden /> Stop</button><time>{clock(Date.now() - t.startedAt)}</time></div>
          : <><p className={`cp-result ${t.status}`}><i className={`cp-dot ${t.status === 'done' ? 'ok' : 'failed'}`} aria-hidden />{t.status === 'done' ? 'Finished.' : t.status === 'stopped' ? 'Stopped.' : t.error || 'Sabi could not finish this.'}</p>
            {t.answer && !t.lesson && <p className="cp-answer">{t.answer}</p>}
            <div className="cp-next"><AskBox id="cp-next" label="What should Sabi do next" sendLabel="Start" placeholder="What next?" compact onAsk={start} autoFocus /><button type="button" className="ui-btn" onClick={() => start(t.text)}>Do it again</button><button type="button" className="ui-btn icon" aria-label="Close this task" onClick={() => { void d.call('task.stop'); d.clearTask(); setPending(null); }}><X size={17} /></button></div></>}
      </section>}

      {tab === 'history' && <section className="ax-page cp-page">
        {open ? <><button type="button" className="ui-btn sm" onClick={() => setOpen(null)}>Back</button><p className="cp-kicker">{[open.app ? `In ${open.app}` : '', ago(open.when)].filter(Boolean).join(' · ')}</p><h1 className="cp-h">{open.text}</h1><Steps steps={open.steps ?? []} from={999} />{open.answer && <p className="cp-answer">{open.answer}</p>}<div className="cp-acts"><button type="button" className="ui-btn primary" onClick={() => start(open.text)}>Do it again</button></div></>
          : <><h1 className="ax-hero-h">What Sabi <span className="ax-key">did</span></h1>
            {S.history.length ? <><ul className="cp-list">{S.history.map((h) => <li key={h.id}><button type="button" onClick={async () => setOpen((await d.call<HistoryItem>('history.open', { id: h.id })) ?? h)}><i className={`cp-dot ${h.result === 'done' ? 'ok' : 'failed'}`} aria-hidden /><b>{h.text}</b><span>{[h.app, ago(h.when)].filter(Boolean).join(' · ')}</span></button></li>)}</ul><div><button type="button" className="ui-btn sm" onClick={() => void d.call('history.clear')}>Clear the list</button></div></> : <p className="ax-p">Nothing yet. Tasks you give Sabi show here.</p>}</>}
      </section>}

      {tab === 'browser' && <section className="ax-page cp-page">
        <h1 className="ax-hero-h">Sabi's <span className="ax-key">browser</span></h1>
        <p className="ax-p">Sabi has its own browser for web tasks, so it does not take over yours. Bring your sign-ins into it, so sites know you there too.</p>
        <h2 className="cp-h2">Bring your sign-ins</h2>
        {found === null ? <div><button type="button" className="ui-btn" onClick={async () => { const f = (await d.call<Found[]>('browser.find')) ?? []; setFound(f); if (f[0]) setPick({ browser: f[0].id, profile: f[0].profiles[0]?.id ?? '' }); }}>Look for my browsers</button></div>
          : !found.length ? <p className="ax-p">Sabi did not find a browser it can read on this computer.</p>
            : <><div className="cp-browsers" role="radiogroup" aria-label="Browser">{found.map((f) => <label key={f.id} className={pick?.browser === f.id ? 'on' : ''}><input type="radio" name="cp-br" checked={pick?.browser === f.id} onChange={() => setPick({ browser: f.id, profile: f.profiles[0]?.id ?? '' })} /><b>{f.name}</b>{f.profiles.length > 1 && <select className="ui-input" aria-label={`${f.name} profile`} value={pick?.browser === f.id ? pick.profile : f.profiles[0].id} onChange={(e) => setPick({ browser: f.id, profile: e.target.value })}>{f.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</label>)}</div>
              <div><button type="button" className="ui-btn primary" disabled={!pick} onClick={async () => { const r = await d.call<{ signins: number; bookmarks: number }>('browser.import', { ...pick, what: ['signins', 'bookmarks'] }); if (r) setNote(`Done. Sabi brought in ${r.signins} sign-ins and ${r.bookmarks} bookmarks.`); }}>Bring them in</button></div></>}
        {(note || S.browser.imported) && <p className="cp-note" role="status">{note || `Brought in: ${S.browser.imported!.signins} sign-ins, ${S.browser.imported!.bookmarks} bookmarks.`}</p>}
        <p className="cp-note"><b>What this does.</b> It copies your bookmarks, and the small files that keep you signed in to sites, from that browser into Sabi's browser on this computer. Nothing is sent anywhere. Passwords are not copied. Close that browser first so its files can be read.</p>
        <div className="cp-rows"><Row title="Use Sabi's browser for web tasks" sub="When off, Sabi uses the browser you already have open."><Toggle on={S.browser.on} label="Use Sabi's browser" onChange={(v) => set({ browserOn: v })} /></Row></div>
        <div><button type="button" className="ui-btn" onClick={() => void d.call('browser.open')}>Open Sabi's browser</button></div>
      </section>}

      {tab === 'settings' && <section className="ax-page cp-page">
        <h1 className="ax-hero-h">Set Sabi <span className="ax-key">up</span></h1>
        <h2 className="cp-h2">How Sabi works</h2>
        <div className="cp-rows">
          <Row title="When you give a task"><Seg label="Mode" value={S.settings.mode} options={MODES.map((m) => [m.id, m.name])} onChange={(v) => set({ mode: v })} /></Row>
          <Row title="Speed" sub="Slow is easier to follow."><Seg label="Speed" value={S.settings.speed} options={[['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']]} onChange={(v) => set({ speed: v })} /></Row>
          <Row title="Look at pictures of the app" sub="Only when Sabi cannot find a thing any other way."><Toggle on={S.settings.useVision} label="Use pictures" onChange={(v) => set({ useVision: v })} /></Row>
          <Row title="See only the app Sabi is using" sub="Pictures never show the rest of your screen."><Toggle on={S.settings.windowOnly ?? true} label="Only the app" onChange={(v) => set({ windowOnly: v })} /></Row>
          <Row title="Make the app fill the screen while Sabi works" sub="This is how Sabi knows where the app is."><Toggle on={S.settings.fitApp ?? true} label="Fill the screen" onChange={(v) => set({ fitApp: v })} /></Row>
          <Row title="Go to the small bar when a task starts" sub="So this window does not cover the app."><Toggle on={S.settings.hideOnTask ?? true} label="Small bar on start" onChange={(v) => set({ hideOnTask: v })} /></Row>
          <Row title="Let Sabi use the real mouse and keyboard" sub="Ask: Sabi asks once for each task."><Seg label="Real mouse" value={S.settings.realInput} options={[['ask', 'Ask'], ['yes', 'Yes'], ['no', 'No']]} onChange={(v) => set({ realInput: v })} /></Row>
        </div>
        <h2 className="cp-h2">What Sabi may do</h2>
        <div className="cp-rows">{(Object.entries(S.perms) as Array<['see' | 'control' | 'point', string]>).map(([k, v]) => <Row key={k} title={PERMS[k][0]} sub={v === 'ok' ? 'Allowed.' : v === 'unavailable' ? 'Not possible on this computer yet.' : PERMS[k][1]}>{v === 'ok' ? <i className="cp-dot ok" aria-hidden /> : v === 'unavailable' ? null : <button type="button" className="ui-btn sm primary" onClick={() => void d.call('perm.ask', { kind: k })}>Allow</button>}</Row>)}</div>
        <h2 className="cp-h2">Sabi always asks before these</h2>
        <Words items={S.settings.askWords} placeholder="Add a word" onChange={(askWords) => set({ askWords })} />
        <p className="ax-fine">Sabi never types passwords or card numbers. You type those yourself.</p>
        <h2 className="cp-h2">Apps Sabi must never touch</h2>
        <Words items={S.settings.neverApps} placeholder="Name of an app, for example Bank" onChange={(neverApps) => set({ neverApps })} />
        <h2 className="cp-h2">Pointer</h2>
        <div className="cp-rows">
          <Row title="Colour"><div className="cp-swatches" role="radiogroup" aria-label="Pointer colour">{COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={S.settings.pointer.color === c} aria-label={c} style={{ background: `var(--c-${c})` }} onClick={() => set({ pointer: { ...S.settings.pointer, color: c } })} />)}</div></Row>
          <Row title="Size"><Seg label="Pointer size" value={S.settings.pointer.size} options={[['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]} onChange={(v) => set({ pointer: { ...S.settings.pointer, size: v } })} /></Row>
          <Row title="Ring around the thing"><Toggle on={S.settings.pointer.ring} label="Ring" onChange={(v) => set({ pointer: { ...S.settings.pointer, ring: v } })} /></Row>
        </div>
        <h2 className="cp-h2">Window</h2>
        <div className="cp-rows">
          <Row title="Keep Sabi above other windows"><Toggle on={S.settings.onTop} label="Keep above" onChange={(v) => set({ onTop: v })} /></Row>
          <Row title="Open as"><Seg label="Open as" value={S.settings.startAs} options={[['app', 'Window'], ['bar', 'Small bar']]} onChange={(v) => set({ startAs: v })} /></Row>
          <Row title="Read steps out loud"><Toggle on={S.settings.voice} label="Voice" onChange={(v) => set({ voice: v })} /></Row>
          <Row title="Stop key" sub="Press this at any time to stop Sabi."><span className="ui-chip">{S.settings.stopKey}</span></Row>
        </div>
        <h2 className="cp-h2">Reports</h2>
        <div className="cp-rows">
          <Row title="Share usage and error reports" sub="When something breaks, Sabi tells us what broke, on which system and version. Never what you type, your tasks, or pictures of your screen."><Toggle on={(S.settings.telemetry ?? true) && telemetryOn()} label="Share reports" onChange={(v) => { setTelemetry(v); set({ telemetry: v }); }} /></Row>
          {S.version && <Row title="Version"><span className="ui-chip">{S.version}</span></Row>}
        </div>
      </section>}
    </div>
  );
}

/** A lesson (Teach me): the parts Sabi shows, what it says about the one shown now, and the buttons to move or ask. */
function LessonView({ t, live, call }: { t: Task; live: boolean; call: (name: string, payload?: unknown) => Promise<unknown> }) {
  const L = t.lesson!;
  const [ask, setAsk] = useState('');
  const now = L.parts[L.at];
  const tour = L.parts.filter((p) => p.kind === 'part'), practice = L.parts.filter((p) => p.kind === 'do');
  const List = ({ title, items }: { title: string; items: typeof L.parts }) => items.length === 0 ? null : <div><h3>{title}</h3><ol>{items.map((p) => <li key={p.n} className={p.status} aria-current={p.status === 'now' ? 'step' : undefined}><i className={`cp-dot ${p.status === 'done' ? 'ok' : p.status === 'now' ? 'doing' : p.status}`} aria-hidden />{p.name}</li>)}</ol></div>;
  return <div className="cp-lesson">
    <aside className="cp-parts" aria-label="This lesson"><List title="The parts of the app" items={tour} /><List title="Now you try" items={practice} /></aside>
    <div className="cp-now">
      {live && now && <>
        <p className="cp-kicker">{now.kind === 'do' ? 'You do this' : 'Sabi shows you'} · {L.at + 1} of {L.parts.length}</p>
        <h2 key={now.n}>{now.name}</h2>
        <p key={`${now.n}:${L.say}`} className="cp-say">{L.picking ? 'Click the thing you want to know about. Sabi tells you what it is.' : L.say}</p>
        {t.answer && !L.picking && <p className="cp-answer">{t.answer}</p>}
        <div className="cp-acts">
          {L.picking ? <button type="button" className="ui-btn" onClick={() => void call('task.point.cancel')}>Cancel</button> : <>
            <button type="button" className="ui-btn icon" aria-label="Back" disabled={L.at === 0} onClick={() => void call('task.back')}><ArrowLeft size={17} aria-hidden /></button>
            {now.kind === 'do'
              ? <button type="button" className="ui-btn primary" onClick={() => void call('task.did')}><Check size={16} aria-hidden /> I did it</button>
              : <button type="button" className="ui-btn primary" onClick={() => void call('task.next')}>Next <ArrowRight size={16} aria-hidden /></button>}
            <button type="button" className="ui-btn" onClick={() => void call('task.again')}>Show me again</button>
            <button type="button" className="ui-btn" onClick={() => void call('task.point')}><Crosshair size={16} aria-hidden /> What is this?</button>
            {now.kind === 'do' && <button type="button" className="ui-btn" onClick={() => void call('task.next')}>Skip</button>}
          </>}
        </div>
        <div className="cp-next"><AskBox id="cp-ask-lesson" label="Ask Sabi about this" sendLabel="Ask" placeholder="Ask about this, in your own words" compact value={ask} onChange={setAsk} onAsk={(q) => { setAsk(''); void call('task.ask', { text: q }); }} /></div>
      </>}
      {!live && t.answer && <p className="cp-answer">{t.answer}</p>}
    </div>
  </div>;
}

function Words({ items, placeholder, onChange }: { items: string[]; placeholder: string; onChange: (next: string[]) => void }) {
  const [v, setV] = useState('');
  return <>
    <div className="cp-words">{items.length ? items.map((w) => <span key={w} className="ui-chip">{w}<button type="button" aria-label={`Remove ${w}`} onClick={() => onChange(items.filter((x) => x !== w))}><X size={13} /></button></span>) : <span className="ax-fine">None yet.</span>}</div>
    <form className="cp-add" onSubmit={(e) => { e.preventDefault(); const w = v.trim().toLowerCase(); if (w && !items.includes(w)) onChange([...items, w]); setV(''); }}><input className="ui-input" value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} maxLength={40} /><button type="submit" className="ui-btn sm">Add</button></form>
  </>;
}
