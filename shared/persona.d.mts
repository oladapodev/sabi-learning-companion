export type PersonaState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'drawing' | 'pointing' | 'yourTurn' | 'celebrate' | 'curious' | 'surprised' | 'oops' | 'wink' | 'proud';
export const PERSONA_STATES: PersonaState[];
export const PERSONA_EMOTIONS: PersonaState[];
export const PERSONA_COPY: Record<PersonaState, string>;
export const POINTER_TIP: { x: number; y: number };
export const PERSONA_INNER: string;
export const PERSONA_SVG: string;
export function attachGaze(root?: ParentNode): () => void;
