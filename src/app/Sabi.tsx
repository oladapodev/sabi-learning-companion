import { memo, useEffect } from 'react';
import { PERSONA_SVG, attachGaze, type PersonaState } from '../../shared/persona.mjs';
import '../../shared/persona.css';

export type { PersonaState };

const MARKUP = { __html: `<span class="sp-ring"></span>${PERSONA_SVG}` };

/** Sabi, the teacher. One SVG rig; `state` picks the face. The rig is static markup, so React never diffs it. */
export const Sabi = memo(function Sabi({ state = 'idle', look = 'gele', size, className = '', id }: { state?: PersonaState; look?: 'gele' | 'fila'; size?: number | string; className?: string; id?: string }) {
  return <span id={id} className={`sabi-persona ${className}`} data-state={state} data-look={look} aria-hidden
    style={size ? ({ '--sp-size': typeof size === 'number' ? `${size}px` : size } as React.CSSProperties) : undefined}
    dangerouslySetInnerHTML={MARKUP} />;
});

/** Every Sabi on screen looks at the pointer. Call once near the root. */
export function useSabiGaze() { useEffect(() => attachGaze(), []); }
