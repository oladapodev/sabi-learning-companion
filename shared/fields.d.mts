export type FieldId = 'maths' | 'science' | 'business' | 'computer' | 'language' | 'health' | 'history' | 'life';
export interface Field { id: FieldId; name: string; color: string; icon: string; examples: string[] }
export const FIELDS: Field[];
export const FIELD_IDS: FieldId[];
export function fieldOf(id: string | null | undefined): Field;
