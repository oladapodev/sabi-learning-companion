import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { __testTransport, browserOf, consent, flush, linkAccount, onConsent, osOf, reportError, setTelemetry, telemetryOn, track, unlinkAccount } from '../src/lib/telemetry';

let sent: Array<{ v: number; ctx: Record<string, unknown>; events: Array<{ name: string; props?: Record<string, unknown>; error?: Record<string, unknown> }> }> = [];
beforeEach(() => { localStorage.clear(); sent = []; __testTransport((body) => sent.push(JSON.parse(body))); });
afterEach(() => { __testTransport(null); vi.useRealTimers(); });

describe('reports from the web app', () => {
  it('knows the system and the browser from what the browser says', () => {
    expect(osOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36')).toBe('linux');
    expect(osOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(osOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(osOf('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('android');
    expect(osOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('ios');
    expect(browserOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36')).toBe('Chrome 130');
    expect(browserOf('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0')).toBe('Edge 130');
    expect(browserOf('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0')).toBe('Firefox 132');
    expect(browserOf('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15')).toBe('Safari 17');
  });

  it('sends events in one batch, with who sent them but nothing about the person', () => {
    track('page_view', { page: 'learn' });
    track('class_started', { level: 'normal', look: 'auto', way: 'story', planned: true, changedPlan: false });
    expect(sent).toHaveLength(0); // waits for the timer, a full queue, or the page being hidden
    flush();
    expect(sent).toHaveLength(1);
    const { v, ctx, events } = sent[0];
    expect(v).toBe(1);
    expect(events.map((e) => e.name)).toEqual(['page_view', 'class_started']);
    expect(ctx.app).toBe('web');
    expect(String(ctx.id)).toMatch(/^[\w-]{10,}$/);
    expect(ctx.id).toBe(ctx.session); // not asked yet: the id lasts for this visit only
    expect(Object.keys(ctx).sort()).toEqual(['app', 'browser', 'build', 'id', 'lang', 'os', 'screen', 'session', 'theme', 'version']);
  });

  it('keeps nothing on the device before the person has answered', () => {
    localStorage.setItem('sabi.tid', 'an-id-from-an-older-version');
    track('page_view', { page: 'learn' }); flush();
    track('page_view', { page: 'classes' }); flush();
    expect(consent()).toBe('unset');
    expect(sent[0].ctx.id).toBe(sent[1].ctx.id);          // one visit, one id
    expect(sent[0].ctx).not.toHaveProperty('consent');
    expect(localStorage.getItem('sabi.tid')).toBeNull();   // and the old stored id is gone
  });

  it('after a yes the device keeps one id, and says so with every batch', () => {
    track('page_view', { page: 'learn' }); flush();
    setTelemetry(true); flush();
    track('page_view', { page: 'classes' }); flush();
    expect(consent()).toBe('yes');
    const yes = sent.at(-2)!, later = sent.at(-1)!;
    expect(yes.events.map((e) => e.name)).toEqual(['telemetry_on']);
    expect(yes.ctx.consent).toBe('yes');
    expect(later.ctx.id).toBe(yes.ctx.id);
    expect(later.ctx.id).not.toBe(later.ctx.session);
    expect(localStorage.getItem('sabi.tid')).toBe(later.ctx.id);
    expect(Object.keys(later.ctx).sort()).toEqual(['app', 'browser', 'build', 'consent', 'id', 'lang', 'os', 'screen', 'session', 'theme', 'version']);
  });

  it('after a no it sends one last event, forgets the id, and then nothing', () => {
    setTelemetry(true); flush();
    setTelemetry(false);
    expect(sent.at(-1)!.events.map((e) => e.name)).toEqual(['telemetry_off']);
    const n = sent.length;
    track('page_view', { page: 'learn' }); flush();
    expect(sent).toHaveLength(n);
    expect(consent()).toBe('no');
    expect(localStorage.getItem('sabi.tid')).toBeNull();
  });

  it('links a signed-in person to their account only after a yes, once, and never names them', () => {
    linkAccount(); flush();
    expect(sent).toHaveLength(0);                           // not asked yet: no link
    const heard: string[] = []; const stop = onConsent(() => { heard.push('yes'); linkAccount(); });
    setTelemetry(true);
    linkAccount(); linkAccount(); flush();
    stop();
    const names = sent.flatMap((b) => b.events.map((e) => e.name));
    expect(heard).toEqual(['yes']);
    expect(names.filter((n) => n === 'account_linked')).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toMatch(/email|@|"name":"(?!telemetry_on|account_linked)[^"]*"/);
    unlinkAccount(); linkAccount(); flush();                // signed out and in again: linked again
    expect(sent.flatMap((b) => b.events.map((e) => e.name)).filter((n) => n === 'account_linked')).toHaveLength(2);
  });

  it('sends at once when twenty events are waiting', () => {
    for (let i = 0; i < 20; i++) track('page_view', { page: 'learn' });
    expect(sent).toHaveLength(1);
    expect(sent[0].events).toHaveLength(20);
  });

  it('cuts long words and drops empty values', () => {
    track('setting_changed', { key: 'x'.repeat(400), nothing: undefined, none: null, ms: 12.3456 });
    flush();
    const p = sent[0].events[0].props!;
    expect(String(p.key)).toHaveLength(120);
    expect(p).not.toHaveProperty('nothing');
    expect(p).not.toHaveProperty('none');
    expect(p.ms).toBe(12.35);
  });

  it('reports a crash with its stack, and the same crash only once a minute', () => {
    const boom = new TypeError('x is undefined');
    reportError(boom, { source: 'window' });
    reportError(boom, { source: 'window' });
    flush();
    const errors = sent.flatMap((b) => b.events).filter((e) => e.name === '$error');
    expect(errors).toHaveLength(1);
    expect(errors[0].error).toMatchObject({ type: 'TypeError', message: 'x is undefined', handled: false, source: 'window' });
    expect(String(errors[0].error!.stack)).toContain('telemetry-web.test');
  });

  it('a crash nobody caught is sent at once; a caught one waits for the batch', () => {
    reportError(new Error('caught'), { source: 'react', handled: true, component: 'in Explore' });
    expect(sent).toHaveLength(0);
    reportError(new Error('not caught'), { source: 'promise' });
    expect(sent).toHaveLength(1);
    expect(sent[0].events.map((e) => e.error?.message)).toEqual(['caught', 'not caught']);
    expect(sent[0].events[0].error?.component).toBe('in Explore');
  });

  it('things that are not errors still make a report', () => {
    reportError('a plain string', { source: 'promise' });
    reportError({ code: 7 }, { source: 'promise' });
    const errors = sent.flatMap((b) => b.events);
    expect(errors.map((e) => e.error?.message)).toEqual(['a plain string', '{"code":7}']);
  });

  it('the switch: off sends one last event and then nothing', () => {
    expect(telemetryOn()).toBe(true);
    track('page_view', { page: 'learn' });
    setTelemetry(false);
    expect(telemetryOn()).toBe(false);
    expect(sent.flatMap((b) => b.events).map((e) => e.name)).toEqual(['page_view', 'telemetry_off']);
    track('page_view', { page: 'classes' });
    reportError(new Error('after'), { source: 'window' });
    flush();
    expect(sent).toHaveLength(1);
    setTelemetry(true);
    track('page_view', { page: 'classes' }); flush();
    expect(sent).toHaveLength(2);
  });
});
