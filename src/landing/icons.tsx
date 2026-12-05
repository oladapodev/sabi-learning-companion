import { Calculator, FlaskConical, HeartPulse, Landmark, Languages, Laptop, Lightbulb, Store, type LucideIcon } from 'lucide-react';
import type { FieldId } from '../../shared/fields.mjs';

/** The lucide icon for each field of study (names come from shared/fields.mjs). */
const ICONS: Record<FieldId, LucideIcon> = { maths: Calculator, science: FlaskConical, business: Store, computer: Laptop, language: Languages, health: HeartPulse, history: Landmark, life: Lightbulb };

export function FieldIcon({ id, size = 18 }: { id: FieldId; size?: number }) {
  const I = ICONS[id];
  return <I size={size} strokeWidth={2.2} aria-hidden />;
}
