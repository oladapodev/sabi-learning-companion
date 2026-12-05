// The small pictures for each kind of computer, next to its download.
import { siApple, siLinux } from 'simple-icons';
import type { Os } from './downloads';

/** Four panes: the usual sign for Windows. */
const WINDOWS = 'M0 3.45 9.75 2.1v9.4H0V3.45Zm10.95-1.5L24 0v11.4H10.95V1.95ZM0 12.6h9.75v9.45L0 20.7v-8.1Zm10.95 0H24V24l-13.05-1.8v-9.6Z';

export function OsIcon({ os, size = 20 }: { os: Os; size?: number }) {
  const d = os === 'linux' ? siLinux.path : os === 'mac' ? siApple.path : WINDOWS;
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden focusable="false"><path d={d} /></svg>;
}
export const OS_NAME: Record<Os, string> = { linux: 'Linux', windows: 'Windows', mac: 'Mac', phone: 'a phone', other: '' };
