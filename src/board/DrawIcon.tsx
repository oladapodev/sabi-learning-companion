/** One drawing from the library (shared/drawings.mjs): a lucide icon, or one of Sabi's own drawings for things
 * lucide does not have. Heavy round dark ink, the same look as the landing page's field tiles. */
import type { ReactNode } from 'react';
import { lucideFor } from './drawIcons';

const INK = '#0A0A0B';
/** Sabi's own drawings, in lucide's 24-unit space and stroke style. */
const CUSTOM: Record<string, ReactNode> = {
  mango: <><path d="M6 13.5C6 8 10 5 14.5 5.5 19 6 20.5 10.5 19 14.5 17.4 18.8 13 20.5 9.6 19.6 7.4 19 6 16.6 6 13.5Z" /><path d="M14.5 5.5C14.6 4 15.4 2.8 16.8 2.2" /><path d="M15.5 4C17.6 3.2 19.6 3.8 20.6 5.6 18.6 6.2 16.8 5.8 15.5 4Z" /></>,
  tomato: <><circle cx="12" cy="13.5" r="7.5" /><path d="M8.5 6.8 12 8.5l3.5-1.7M12 8.5V4.5" /></>,
  virus: <><circle cx="12" cy="12" r="5.5" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.3 5.3l2.8 2.8M15.9 15.9l2.8 2.8M18.7 5.3l-2.8 2.8M8.1 15.9l-2.8 2.8" /><circle cx="10.5" cy="11" r=".6" /><circle cx="13.5" cy="13" r=".6" /></>,
  cell: <><ellipse cx="12" cy="12" rx="9.5" ry="7.5" /><circle cx="13" cy="11.5" r="3" /><circle cx="7" cy="14" r=".7" /><circle cx="16.5" cy="15.5" r=".7" /></>,
  yam: <><path d="M4 15c0-5 5-9.5 10-9.5 4 0 6.5 2.5 6.5 5.5 0 4.5-5.5 8.5-11 8.5C6 19.5 4 18 4 15Z" /><path d="M9 11.5h.01M13 9.5h.01M15 13h.01" /></>,
  naira: <><path d="M7 20V4l10 16V4M4 10h16M4 14h16" /></>,
  'market-stall': <><path d="M3 9h18l-1.6-5H4.6Z" /><path d="M3 9a2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0" /><path d="M5 11.5V21M19 11.5V21M3 16h18" /><circle cx="9" cy="14" r="1.2" /><circle cx="12.5" cy="14" r="1.2" /></>,
  keke: <><path d="M4 16.5V9.5A3.5 3.5 0 0 1 7.5 6H14l4.5 5.5v5" /><path d="M4 10h14" /><path d="M11 6v4" /><circle cx="7" cy="17.5" r="2.2" /><circle cx="17" cy="17.5" r="2.2" /><path d="M9.2 17.5h5.6M18.5 16.5H21" /></>,
  generator: <><rect x="3" y="8" width="18" height="11" rx="2" /><path d="M7 8V5h10v3" /><circle cx="9" cy="13.5" r="2.5" /><path d="M15 12h3M15 15h3M6 19v1.5M18 19v1.5" /></>,
  cow: <><path d="M7.5 8.5c0-1.9 1.4-3.5 3.2-3.5h2.6c1.8 0 3.2 1.6 3.2 3.5v5.5a4.5 4.5 0 0 1-9 0Z" /><path d="M7.5 7.5C5.2 7.5 3.5 6 3.5 3.8M16.5 7.5c2.3 0 4-1.5 4-3.7" /><path d="M7.5 10H4.5M16.5 10h3" /><ellipse cx="12" cy="16.2" rx="3.4" ry="2.4" /><path d="M10.6 16.2h.01M13.4 16.2h.01M10 10.5h.01M14 10.5h.01" /></>,
  goat: <><path d="M8 8.5C8 6.6 9.3 5 11 5h2c1.7 0 3 1.6 3 3.5V13c0 2.8-1.8 5-4 5s-4-2.2-4-5Z" /><path d="M9 6C8.2 3.6 6.2 2.6 4 3M15 6c.8-2.4 2.8-3.4 5-3" /><path d="M8 9.5H5M16 9.5h3M12 18v3.5" /><path d="M10.5 10.5h.01M13.5 10.5h.01" /></>,
  farm: <><path d="M2 21c3.5-5.5 16.5-5.5 20 0" /><path d="M7 21c1.4-3 3.4-4.6 5-4.8M17 21c-1.4-3-3.4-4.6-5-4.8M12 16.2V21" /><circle cx="17.5" cy="6" r="2.8" /><path d="M6.5 12.5V7.5M6.5 9.5C5 9.5 4 8.5 4 7c1.5 0 2.5 1 2.5 2.5ZM6.5 8.5C8 8.5 9 7.5 9 6c-1.5 0-2.5 1-2.5 2.5Z" /></>,
  bucket: <><path d="M5 9h14l-1.6 11.5H6.6Z" /><path d="M5 9c0-3.3 3.1-5.5 7-5.5S19 5.7 19 9" /><path d="M5.6 13.5h12.8" /></>,
  tap: <><path d="M3 10.5h9.5a3.5 3.5 0 0 1 3.5 3.5v1.5" /><path d="M3 7.5v6" /><path d="M8 10.5V6.5M5.8 6.5h4.4" /><path d="M16 18.5v.01M16 21.5v.01" /></>,
  clinic: <><path d="M4 21V8.5l8-4.5 8 4.5V21" /><path d="M2 21h20" /><path d="M12 9v6M9 12h6" /><path d="M10 21v-3h4v3" /></>,
  classroom: <><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M7.5 20.5l1.8-4.5M16.5 20.5l-1.8-4.5" /><path d="M7 8.5h6M7 11.5h4" /></>,
  mosquito: <><ellipse cx="12" cy="13.5" rx="1.7" ry="4.8" /><circle cx="12" cy="7.3" r="1.5" /><path d="M12 5.8V2.5" /><path d="M10.6 10.5C8 6.5 4.5 6.4 4 8.5s3 3.4 6.6 3.2M13.4 10.5c2.6-4 6.1-4.1 6.6-2s-3 3.4-6.6 3.2" /><path d="M10.6 14.5 6 17.5M10.7 16.8 7.5 21.5M13.4 14.5l4.6 3M13.3 16.8l3.2 4.7" /></>,
};

export function DrawIcon({ id, x, y, size, color = INK, weight = 1.7 }: { id: string; x: number; y: number; size: number; color?: string; weight?: number }) {
  const custom = CUSTOM[id];
  if (custom) return <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={id}>{custom}</svg>;
  const I = lucideFor(id);
  if (!I) return null;
  return <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={id}><I size={24} color={color} strokeWidth={weight} absoluteStrokeWidth={false} /></svg>;
}
