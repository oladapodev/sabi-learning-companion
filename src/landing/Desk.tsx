// "On your computer": what the desktop app does, and where to get it for each kind of computer.
import { memo, useEffect, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import { ArrowDown, ArrowRight, Download } from 'lucide-react';
import { watch } from './fx';
import { TraceHeading } from './Heading';
import { OsIcon } from './Os';
import { RELEASE, fileUrl, type Os } from './downloads';

const WAYS: Array<[string, string]> = [
  ['Teach me', 'Sabi draws a ring around each part of an app and says what it is for. Click anything and ask what it is. Then you do the steps and Sabi checks them.'],
  ['Do it for me', 'Say what you want. Sabi does it while you watch. You can stop it at any time.'],
  ['A small bar', 'Sabi stays above your apps as a small bar. Click Sabi to close it into a circle. Hold and drag to move it.'],
];

/** The desktop app, shown with a real lesson screen and the real small bar. */
export const Desk = memo(function Desk({ onGet }: { onGet: () => void }) {
  const pic = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => watch(pic.current!, (v) => { if (v) setSeen(true); }, 0.3), []);
  return (
    <section id="lp-desk" className="lp-sec dk-sec">
      <div className="lp-wrap">
        <TraceHeading className="sec-h" size={72} lines={[[['Sabi teaches you your own']], [['computer', true]]]} />
        <div className="g12 dk">
          <div className="dk-text">
            <ol className="dk-ways">
              {WAYS.map(([t, d], i) => <li key={t}><span>{i + 1}</span><div><h3>{t}</h3><p>{d}</p></div></li>)}
            </ol>
            <button type="button" className="ui-btn primary dk-get" onClick={onGet}>Get the app <ArrowDown size={17} aria-hidden /></button>
          </div>
          <div className={`dk-pic ${seen ? 'seen' : ''}`} ref={pic}>
            <img className="dk-shot" src="/landing/computer.webp" width={2560} height={1600} loading="lazy" decoding="async" alt="The Computer page of the Sabi desktop app. It asks: what should I do on this computer? Under the box are the ways Sabi can help and things to try." />
            <img className="dk-bar" src="/landing/bar.webp" width={1120} height={392} loading="lazy" decoding="async" alt="The small bar: Sabi in a circle, a box to ask a question, and what Sabi says about the part it is showing." />
          </div>
        </div>
      </div>
    </section>
  );
});

/** Downloads for every kind of computer, each with its own sign. The person's own comes first, in colour. */
export const GetApp = memo(function GetApp({ onOpenApp, os }: { onOpenApp: () => void; os: Os }) {
  const Card = ({ id, name, children }: { id: Os; name: string; children: React.ReactNode }) => (
    <li className="dl-card" data-you={os === id || undefined} style={{ order: os === id ? -1 : 0 }}>
      <div className="dl-head"><span className="dl-os"><OsIcon os={id} size={30} /></span>{os === id && <span className="dl-you">For this computer</span>}</div>
      <h3>{name}</h3>
      {children}
    </li>
  );
  const File = ({ file, label, note }: { file: 'appImage' | 'deb' | 'windows'; label: string; note: string }) => (
    <a className="dl-file" href={fileUrl(file)} download onClick={() => track('download_clicked', { file, from: 'downloads' })}><Download size={18} aria-hidden /><span><b>{label}</b><small>{note}</small></span></a>
  );
  return (
    <section id="lp-get" className="lp-sec">
      <div className="lp-wrap">
        <TraceHeading className="sec-h center" size={72} lines={[[['Get Sabi for your '], ['computer', true]]]} />
        <p className="sec-sub">Free. Version {RELEASE.version}.{os === 'phone' ? ' On a phone, use Sabi in your browser.' : ''}</p>
        <ul className="dl">
          <Card id="linux" name="Linux">
            <File file="appImage" label="AppImage" note="Works on most Linux computers" />
            <File file="deb" label=".deb" note="Ubuntu, Debian, Pop!_OS, Mint" />
            <p>Made for GNOME on Wayland.</p>
          </Card>
          <Card id="windows" name="Windows">
            <File file="windows" label="Installer (.exe)" note="Windows 10 and 11" />
            <p>New. The Windows app is not fully tested yet. Windows may warn you before it opens the installer.</p>
          </Card>
          <Card id="mac" name="Mac">
            <button type="button" className="dl-file" onClick={onOpenApp}><ArrowRight size={18} aria-hidden /><span><b>Use Sabi in your browser</b><small>Classes work on every computer</small></span></button>
            <p>The Mac app is not ready yet.</p>
          </Card>
        </ul>
        <p className="dl-fine">The app opens Sabi from this website, so it needs the internet.</p>
      </div>
    </section>
  );
});
