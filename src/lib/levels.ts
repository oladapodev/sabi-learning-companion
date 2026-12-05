/** How simple a class is. Sent to the teacher with every class request (server/explore.mjs has the rules for each). */
export const LEVELS = [
  { id: 'easy', name: 'Very simple' },
  { id: 'normal', name: 'Normal' },
  { id: 'deep', name: 'More detail' },
] as const;
export type Level = (typeof LEVELS)[number]['id'];
export const DEFAULT_LEVEL: Level = 'normal';
