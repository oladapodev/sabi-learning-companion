import { Volume2, Bot, Gauge } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { useMetricsStore } from '../engine/metricsStore';
import { Dialog } from './kit';
import { ServiceStatus, VoiceControls } from './VoiceSettings';

/** "Voice & AI": a side sheet opened from a class screen, so the learner can change the voice without leaving the class. */
export function SettingsDrawer({ onClose, server, online, prefs, setPrefs, onOpenAccount }: {
  onClose: () => void; server: ServerStatus | null; online: boolean; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void; onOpenAccount?: () => void;
}) {
  const m = useMetricsStore();
  const ms = (n?: number) => (n != null ? `${n} ms` : '—');
  return (
    <Dialog kind="side" label="Voice and AI settings" title="Voice & AI" closeLabel="Close settings" onClose={onClose} className="ax-settings">
      <div className="ax-settings-body">
        <section><h3><Volume2 size={16} aria-hidden /> Voice</h3><VoiceControls server={server} prefs={prefs} setPrefs={setPrefs} />
          {m.fallback && <p className="ax-fine warn">The last line used the backup voice: {m.fallback}.</p>}</section>
        <section><h3><Bot size={16} aria-hidden /> What is switched on</h3><ServiceStatus server={server} online={online} prefs={prefs} setPrefs={setPrefs} /></section>
        <section><h3><Gauge size={16} aria-hidden /> Last measured</h3>
          <dl className="ax-metrics">
            <div><dt>First caption after a question</dt><dd>{ms(m.captionMs)}</dd></div>
            <div><dt>First live-answer text</dt><dd>{ms(m.aiFirstMs)}</dd></div>
            <div><dt>Voice starts</dt><dd>{ms(m.firstAudioMs)}</dd></div>
            <div><dt>Voice used</dt><dd>{m.provider ? (m.provider === 'elevenlabs' ? 'Main' : m.provider === 'azure' ? 'Backup' : m.provider) : '—'}</dd></div>
          </dl>
        </section>
        {onOpenAccount && <button type="button" className="ui-btn glass wide" onClick={onOpenAccount}>All settings</button>}
      </div>
    </Dialog>
  );
}
