import { Calculator, FlaskConical, Store, Laptop, Languages, HeartPulse, Landmark, Lightbulb, type LucideIcon } from 'lucide-react';
import { fieldOf, type FieldId } from '../../shared/fields.mjs';

const ICONS: Record<string, LucideIcon> = { Calculator, FlaskConical, Store, Laptop, Languages, HeartPulse, Landmark, Lightbulb };

/** The icon for a field of study. Colour comes from the nearest `data-field` (see ui.css). */
export function FieldIcon({ field, size = 16 }: { field: FieldId | string | null | undefined; size?: number }) {
  const Icon = ICONS[fieldOf(field).icon] ?? Lightbulb;
  return <Icon size={size} strokeWidth={2.2} aria-hidden />;
}

/** A glossy field chip: colour dot with the icon, then the field name. */
export function FieldChip({ field, pressed, onClick }: { field: FieldId; pressed?: boolean; onClick?: () => void }) {
  const f = fieldOf(field);
  return <button type="button" className="ui-field-chip" data-field={f.id} aria-pressed={pressed} onClick={onClick}><i><FieldIcon field={f.id} /></i>{f.name}</button>;
}
