// @vitest-environment node
// The server is the last guard: whatever an app sends by mistake, content must not get through.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
// @ts-expect-error server runtime JavaScript
import { CATALOGUE, cleanBatch, looksLikeAppName } from '../server/telemetry.mjs';

const require = createRequire(import.meta.url);
const desktop = require('../desktop/lib/telemetry.cjs') as { CATALOGUE: Record<string, Record<string, unknown>> };
const ctx = (app: string) => ({ app, version: '0.2.2', build: 'abc1234', id: '8c1b873c-6da9-4085-b165-549b13c685b0', session: '2c3c8600-98f3-4909-94e2-174fd218a4e8', os: 'linux' });
const clean = (app: string, events: unknown[]) => { const out = cleanBatch({ v: 1, ctx: ctx(app), events }) as { events?: Array<{ name: string; props?: Record<string, unknown> }> } | null; return out?.events ?? []; };

describe('the server as the last guard', () => {
  it('an app name is a short display name, never a sentence or a file name', () => {
    for (const ok of ['Calculator', 'LibreOffice Calc', 'Firefox Web Browser', 'Visual Studio Code', 'GNOME Text Editor', 'Zen Browser']) expect(looksLikeAppName(ok)).toBe(true);
    for (const no of ['please open my bank file and send it to my brother now', 'secret.xlsx', 'Budget 2026.ods', 'notes.txt for Ada', 'x'.repeat(60)]) expect(looksLikeAppName(no)).toBe(false);
  });

  it('a task sentence sent as the app, or as a reason, is dropped; the rest of the event is kept', () => {
    const [e] = clean('desktop-main', [{ t: Date.now(), name: 'task_ended', props: { mode: 'auto', result: 'done', app: 'please open my bank file secret.xlsx and send it', reason: 'I typed a whole sentence here', steps: 3 } }]);
    expect(e.props).toEqual({ mode: 'auto', result: 'done', steps: 3 });
    const [k] = clean('desktop-main', [{ t: Date.now(), name: 'step_failed', props: { kind: 'click', reason: 'no_change', app: 'LibreOffice Calc' } }]);
    expect(k.props).toEqual({ kind: 'click', reason: 'no_change', app: 'LibreOffice Calc' });
  });

  it('words typed by a person never pass as a web event prop', () => {
    const [e] = clean('web', [{ t: Date.now(), name: 'class_started', props: { level: 'normal', look: 'auto', way: 'story', planned: true, changedPlan: false, topic: 'where does the money in my shop go', level2: 'x' } }]);
    expect(e.props).toEqual({ level: 'normal', look: 'auto', way: 'story', planned: true, changedPlan: false });
    const [p] = clean('web', [{ t: Date.now(), name: 'page_view', props: { page: 'how do I pay my rent' } }]);
    expect(p.props ?? {}).toEqual({});
  });

  it('accepts what the web app really sends for a class', () => {
    const got = clean('web', [
      { t: Date.now(), name: 'class_ended', props: { beats: 14, seconds: 96, checks: 2, correct: 1, questions: 1, field: 'business', reason: 'finished' } },
      { t: Date.now(), name: 'check_answered', props: { correct: false, skipped: true } },
      { t: Date.now(), name: 'class_first_beat', props: { ms: 1382, provider: 'DeepSeek' } },
    ]);
    expect(got.map((e) => e.props)).toEqual([
      { beats: 14, seconds: 96, checks: 2, correct: 1, questions: 1, field: 'business', reason: 'finished' },
      { correct: false, skipped: true },
      { ms: 1382, provider: 'DeepSeek' },
    ]);
  });

  it('knows every event and prop the desktop app can send', () => {
    for (const [name, props] of Object.entries(desktop.CATALOGUE)) {
      const spec = (CATALOGUE as Record<string, { props: Record<string, string> }>)[name];
      expect(spec, `the server does not know "${name}"`).toBeTruthy();
      for (const p of Object.keys(props)) expect(Object.keys(spec.props), `${name}.${p}`).toContain(p);
    }
  });

  it('an event from the wrong program is dropped', () => {
    expect(clean('web', [{ t: Date.now(), name: 'task_ended', props: { mode: 'auto', result: 'done' } }])).toEqual([]);
    expect(clean('desktop-main', [{ t: Date.now(), name: 'class_started', props: { level: 'normal' } }])).toEqual([]);
  });
});
