import type { ReactNode } from 'react';
import type { FieldId } from '../../shared/fields.mjs';

// The landing page's lazy-drawn field icons (src/landing/Bento.tsx), redrawn here so the app does not load landing code.
// One dark 2.5px line, white fills, on a solid field-colour tile.
const ART: Record<FieldId, ReactNode> = {
  maths: <><circle className="ax-ink ax-fw" cx="20" cy="20" r="8" /><circle className="ax-ink ax-fw" cx="44" cy="44" r="8" /><path className="ax-ink" d="M47 14 L17 50" /></>,
  science: <><path className="ax-ink ax-fw" d="M25 9 H39 M28 10 V26 L14 50 Q11 57 19 57 H45 Q53 57 50 50 L36 26 V10" /><path className="ax-ink" d="M18 44 H46" /></>,
  business: <><path className="ax-ink" d="M14 28 V55 H50 V28" /><path className="ax-ink ax-fw" d="M10 25 L16 10 H48 L54 25 Q48 31 42 25 Q37 31 32 25 Q27 31 22 25 Q16 31 10 25 Z" /><path className="ax-ink" d="M27 55 V42 H37 V55" /></>,
  computer: <><rect className="ax-ink ax-fw" x="12" y="12" width="40" height="29" rx="5" /><path className="ax-ink" d="M6 50 H58" /></>,
  language: <><path className="ax-ink ax-fw" d="M12 14 H52 Q56 14 56 18 V40 Q56 44 52 44 H28 L18 54 L20 44 H12 Q8 44 8 40 V18 Q8 14 12 14 Z" /><path className="ax-ink" d="M18 25 H44 M18 33 H36" /></>,
  health: <><path className="ax-ink ax-fw" d="M32 54 C16 42 8 32 10 22 C12 12 26 10 32 20 C38 10 52 12 54 22 C56 32 48 42 32 54 Z" /><path className="ax-ink" d="M16 31 H25 L29 25 L35 38 L39 31 H48" /></>,
  history: <><path className="ax-ink ax-fw" d="M8 22 L32 9 L56 22 Z" /><path className="ax-ink" d="M16 27 V48 M32 27 V48 M48 27 V48 M9 54 H55" /></>,
  life: <><path className="ax-ink ax-fw" d="M32 8 C20 8 13 18 16 28 C18 35 24 38 24 45 H40 C40 38 46 35 48 28 C51 18 44 8 32 8 Z" /><path className="ax-ink" d="M26 51 H38 M28 57 H36" /></>,
};
/** A class with no field: a speech bubble with a spark. */
const NONE = <><path className="ax-ink ax-fw" d="M12 12 H52 Q56 12 56 16 V40 Q56 44 52 44 H26 L16 54 L18 44 H12 Q8 44 8 40 V16 Q8 12 12 12 Z" /><path className="ax-ink" d="M32 20 V36 M24 28 H40" /></>;
/** The guided sales lesson: an open sales book with a coin. */
const BOOK = <><path className="ax-ink ax-fw" d="M8 16 Q20 10 32 16 Q44 10 56 16 V52 Q44 46 32 52 Q20 46 8 52 Z" /><path className="ax-ink" d="M32 16 V52 M14 24 H26 M14 32 H26 M38 24 H50 M38 32 H46" /><circle className="ax-ink ax-fw" cx="48" cy="44" r="7" /></>;

export function FieldArt({ field, size = 48, kind }: { field?: FieldId | null; size?: number; kind?: 'book' }) {
  return <svg className="ax-art" viewBox="0 0 64 64" width={size} height={size} aria-hidden>{kind === 'book' ? BOOK : field ? ART[field] : NONE}</svg>;
}
