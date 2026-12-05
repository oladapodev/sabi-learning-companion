// Fields of study. Each one has its own colour across the product (see docs/design/OVERHAUL_PLAN.md).
// `icon` is a lucide-react icon name. Shared by the server (to label a class) and the client.
export const FIELDS = [
  { id: 'maths', name: 'Maths', color: 'blue', icon: 'Calculator', examples: ['What is a percentage?', 'How do fractions work?'] },
  { id: 'science', name: 'Science', color: 'green', icon: 'FlaskConical', examples: ['What is photosynthesis?', 'How does rain form?'] },
  { id: 'business', name: 'Business', color: 'yellow', icon: 'Store', examples: ['How do I keep a sales book?', 'How do I price my goods?'] },
  { id: 'computer', name: 'Computer', color: 'violet', icon: 'Laptop', examples: ['How to use Excel', 'How to send an email'] },
  { id: 'language', name: 'Language', color: 'pink', icon: 'Languages', examples: ['What is a verb?', 'How do I write a formal letter?'] },
  { id: 'health', name: 'Health', color: 'red', icon: 'HeartPulse', examples: ['How does the heart work?', 'Why do we need sleep?'] },
  { id: 'history', name: 'History', color: 'orange', icon: 'Landmark', examples: ['Who built the Benin walls?', 'How did Nigeria become independent?'] },
  { id: 'life', name: 'Life skills', color: 'cyan', icon: 'Lightbulb', examples: ['How do I save money?', 'How do I write a CV?'] },
];
export const FIELD_IDS = FIELDS.map((f) => f.id);
export const fieldOf = (id) => FIELDS.find((f) => f.id === id) ?? FIELDS[FIELDS.length - 1];
