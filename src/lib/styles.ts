/** How a class looks, and the way Sabi teaches it. The learner can pick both; "auto" lets Sabi choose. Sent with every class request. */
export const LOOKS = [
  { id: 'auto', name: 'Sabi chooses' },
  { id: 'visual', name: 'Pictures and diagrams' },
  { id: 'notes', name: 'Clean notes' },
] as const;
export type Look = (typeof LOOKS)[number]['id'];
export const DEFAULT_LOOK: Look = 'auto';

export const WAYS = [
  { id: 'auto', name: 'Sabi chooses' },
  { id: 'story', name: 'A story' },
  { id: 'howto', name: 'Step by step' },
  { id: 'picture', name: 'Look at a picture' },
  { id: 'compare', name: 'Compare two things' },
  { id: 'cause', name: 'Cause and effect' },
  { id: 'timeline', name: 'In time order' },
  { id: 'sum', name: 'A worked sum' },
] as const;
export type Way = (typeof WAYS)[number]['id'];
export const DEFAULT_WAY: Way = 'auto';
