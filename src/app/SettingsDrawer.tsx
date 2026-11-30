import { useEffect, useRef } from 'react';
import { X, Volume2, Bot, Gauge, ShieldCheck } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { useMetricsStore } from '../engine/metricsStore';

/** "Voice & AI": provider status and latency live here, not in the main UI. */
export function SettingsDrawer({ open, onClose, server, online, prefs, setPrefs }: { open: boolean; onClose: () => void; server: ServerStatus | null; online: boolean; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void }) {
  const m = useMetricsStore();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) panel.current?.querySelector<HTMLElement>('button')?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [open, onClose]);
  const p = server?.primary;
  const Row = ({ name, state, detail, ok }: { name: string; state: string; detail?: string; ok: boolean | null }) => (
    <div className="prov-row"><span className={`prov-dot ${ok === null ? 'idle' : ok ? 'ok' : 'off'}`} aria-hidden /><span className="prov-name">{name}</span><span className="prov-state">{state}</span>{detail && <span className="prov-detail">{detail}</span>}</div>
  );
  return (
    <>
      <div className={`scrim ${open ? 'open' : ''}`} onClick={onClose} aria-hidden />
      <div ref={panel} className={`drawer ${open ? 'open' : ''}`} role="dialog" aria-modal="true" aria-label="Voice and AI settings" aria-hidden={!open} inert={!open}>
        <header className="drawer-head"><h2>Voice &amp; AI</h2><button className="icon-btn" onClick={onClose} aria-label="Close settings"><X size={18} /></button></header>
        <div className="drawer-body">
          <section>
            <h3><Volume2 size={16} aria-hidden /> Voice</h3>
            <Row name="Main voice" ok={!!p} state={p ? `ElevenLabs · ${p[prefs.gender].name}` : 'Not set up'} detail={p ? `${p[prefs.gender].accent} · ${p.model}` : undefined} />
            <Row name="Backup voice" ok={server?.azure ?? null} state={server?.azure ? 'Azure · Nigerian English' : 'Not set up'} detail={server?.azure ? (prefs.gender === 'male' ? 'en-NG-AbeoNeural' : 'en-NG-EzinneNeural') : undefined} />
            {m.fallback && <p className="fine warn">Last line used the backup voice: {m.fallback}.</p>}
            <div className="field"><span className="field-label">Voice</span>
              <div className="seg" role="radiogroup" aria-label="Voice">{(['female', 'male'] as const).map((g) => <button key={g} role="radio" aria-checked={prefs.gender === g} className={prefs.gender === g ? 'on' : ''} onClick={() => setPrefs((x) => ({ ...x, gender: g }))}>{g === 'female' ? 'Female' : 'Male'}</button>)}</div>
            </div>
            <div className="field"><span className="field-label">Speed</span>
              <div className="seg" role="radiogroup" aria-label="Speed">{[0.75, 1, 1.25, 1.5].map((r) => <button key={r} role="radio" aria-checked={prefs.rate === r} className={prefs.rate === r ? 'on' : ''} onClick={() => setPrefs((x) => ({ ...x, rate: r }))}>{r}×</button>)}</div>
            </div>
          </section>
          <section>
            <h3><Bot size={16} aria-hidden /> Answers to your questions</h3>
            {(server?.ai ?? []).length ? server!.ai!.map((a, i) => <Row key={a.name} name={i === 0 ? 'Live answers' : 'Backup'} ok={online} state={a.name} detail={a.model} />) : <Row name="Live answers" ok={false} state="Off" detail="Sabi uses its own prepared answers" />}
            <label className="switch"><input type="checkbox" checked={prefs.aiOn} disabled={!server?.ai?.length} onChange={(e) => setPrefs((x) => ({ ...x, aiOn: e.target.checked }))} /><span className="switch-ui" aria-hidden /> Use live answers</label>
            <p className="fine">Lesson steps and checks come from Sabi's script. Live answers only reply to your own questions, cannot change your book, and are blocked if they give away an answer.</p>
          </section>
          <section>
            <h3><Gauge size={16} aria-hidden /> Last measured</h3>
            <dl className="metrics">
              <div><dt>First caption after a question</dt><dd className="num">{m.captionMs != null ? `${m.captionMs} ms` : '—'}</dd></div>
              <div><dt>First live-answer text</dt><dd className="num">{m.aiFirstMs != null ? `${m.aiFirstMs} ms` : '—'}</dd></div>
              <div><dt>Voice starts</dt><dd className="num">{m.firstAudioMs != null ? `${m.firstAudioMs} ms` : '—'}</dd></div>
              <div><dt>Voice used</dt><dd>{m.provider ? (m.provider === 'elevenlabs' ? 'Main' : m.provider === 'azure' ? 'Backup' : m.provider) : '—'}</dd></div>
            </dl>
          </section>
          <section>
            <h3><ShieldCheck size={16} aria-hidden /> Privacy</h3>
            <p className="fine">Keys stay on the Sabi server. Lessons are saved on this device so you can replay them. Talking uses your browser's speech recognition.</p>
          </section>
        </div>
      </div>
    </>
  );
}
