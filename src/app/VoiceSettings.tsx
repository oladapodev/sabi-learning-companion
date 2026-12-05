import { useEffect, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Voice } from '../engine/voice';

type SetPrefs = (f: (p: Prefs) => Prefs) => void;
export const lookOf = (p: Pick<Prefs, 'gender'>) => (p.gender === 'male' ? 'fila' : 'gele') as 'fila' | 'gele';

/** Voice: female/male, speed, and a sample. `onPlaying` lets the page make Sabi talk while the sample plays. */
export function VoiceControls({ server, prefs, setPrefs, onPlaying }: { server: ServerStatus | null; prefs: Prefs; setPrefs: SetPrefs; onPlaying?: (on: boolean) => void }) {
  const [playing, setPlaying] = useState(false);
  const voice = useRef<Voice | null>(null);
  const report = useRef(onPlaying); report.current = onPlaying;
  useEffect(() => { report.current?.(playing); }, [playing]);
  useEffect(() => () => voice.current?.stop(), []);
  const stop = () => { voice.current?.stop(); setPlaying(false); };
  const canSpeak = !!(server?.primary || server?.azure);
  const sample = () => {
    if (playing) { stop(); return; }
    const cfg = { provider: canSpeak ? 'primary' as const : 'captions' as const, gender: prefs.gender, rate: prefs.rate };
    voice.current ??= new Voice(cfg);
    voice.current.cfg = cfg;
    setPlaying(true);
    voice.current.speak('Hello! I am Sabi. Ask me anything, and I will explain it and draw it for you.').done.then(() => setPlaying(false));
  };
  const v = server?.primary?.[prefs.gender];
  return (
    <div className="ax-voice">
      <div className="ax-row">
        <span className="ax-row-label" id="vc-voice">Voice</span>
        <div className="ui-seg" role="radiogroup" aria-labelledby="vc-voice">
          {(['female', 'male'] as const).map((g) => (
            <button key={g} type="button" role="radio" aria-checked={prefs.gender === g} onClick={() => { stop(); setPrefs((p) => ({ ...p, gender: g })); }}>{g === 'female' ? 'Female' : 'Male'}</button>
          ))}
        </div>
      </div>
      <div className="ax-row">
        <span className="ax-row-label" id="vc-speed">Speed</span>
        <div className="ui-seg" role="radiogroup" aria-labelledby="vc-speed">
          {[0.75, 1, 1.25, 1.5].map((r) => (
            <button key={r} type="button" role="radio" aria-checked={prefs.rate === r} onClick={() => { stop(); setPrefs((p) => ({ ...p, rate: r })); }}>{r}×</button>
          ))}
        </div>
      </div>
      <div className="ax-voice-sample">
        <p className="ax-fine">{v ? `${v.name}, ${v.accent}` : server?.azure ? 'Nigerian English voice' : server ? 'Voice is off on this server. Sabi shows captions.' : 'Checking the voice…'}</p>
        <button type="button" className="ui-btn sm glass" onClick={sample} disabled={!canSpeak}>
          {playing ? <><Square size={14} aria-hidden /> Stop sample</> : <><Play size={14} aria-hidden /> Play a sample</>}
        </button>
      </div>
    </div>
  );
}

/** What is switched on: the voices and the AI that answers questions (from /api/status). */
export function ServiceStatus({ server, online, prefs, setPrefs }: { server: ServerStatus | null; online: boolean; prefs: Prefs; setPrefs: SetPrefs }) {
  const p = server?.primary;
  const Row = ({ name, ok, state, detail }: { name: string; ok: boolean | null; state: string; detail?: string }) => (
    <li className="ax-status-row">
      <span className={`ax-dot ${ok === null ? 'idle' : ok ? 'ok' : 'off'}`} aria-hidden />
      <span className="ax-status-name">{name}</span>
      <span className="ax-status-state">{state}{detail && <small>{detail}</small>}</span>
    </li>
  );
  const ai = server?.ai ?? [];
  return (
    <div className="ax-status">
      {!server ? <p className="ax-fine">Checking the server…</p> : (
        <ul className="ax-status-list">
          <Row name="Main voice" ok={!!p} state={p ? `ElevenLabs, ${p[prefs.gender].name}` : 'Not set up'} detail={p ? p.model : undefined} />
          <Row name="Backup voice" ok={server.azure ? true : null} state={server.azure ? 'Azure, Nigerian English' : 'Not set up'} />
          {ai.length ? ai.map((a, i) => <Row key={a.name} name={i === 0 ? 'AI teacher' : 'Backup AI'} ok={online} state={a.name} detail={a.model} />)
            : <Row name="AI teacher" ok={false} state="Off" detail={online ? 'No AI is set up on this server' : 'Sabi cannot reach the server'} />}
        </ul>
      )}
      <label className="ax-switch">
        <input type="checkbox" checked={prefs.aiOn} disabled={!ai.length} onChange={(e) => setPrefs((x) => ({ ...x, aiOn: e.target.checked }))} />
        <span className="ax-switch-ui" aria-hidden />
        <span>Use live answers in guided lessons</span>
      </label>
      <p className="ax-fine">Keys stay on the Sabi server. If the main voice is busy, Sabi switches to the backup voice by itself.</p>
    </div>
  );
}
