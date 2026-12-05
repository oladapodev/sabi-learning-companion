/** Board backgrounds the learner can pick. The class screen puts `board-bg-<id>` on the board; styles live with the board. */
export const BOARD_BACKGROUNDS = [
  { id: 'plain', name: 'Plain' },
  { id: 'grid', name: 'Grid' },
  { id: 'lines', name: 'Lines' },
  { id: 'blueprint', name: 'Blueprint' },
  { id: 'chalkboard', name: 'Chalkboard' },
  { id: 'paper', name: 'Paper' },
  { id: 'dots', name: 'Dots' },
] as const;
export type BoardBg = (typeof BOARD_BACKGROUNDS)[number]['id'];
export const DEFAULT_BOARD_BG: BoardBg = 'plain';
