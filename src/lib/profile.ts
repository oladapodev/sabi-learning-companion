/** About the learner, asked once in onboarding (#/start). Saved in prefs on this device and sent with each class. */
import type { FieldId } from '../../shared/fields.mjs';

export type AgeId = 'u10' | '10-13' | '14-17' | '18-25' | '26-40' | '40+';
export type SchoolId = 'primary' | 'jss' | 'sss' | 'uni' | 'done' | 'little';
export type ReadsId = 'well' | 'little' | 'listen';

export interface Profile {
  name: string;
  age: AgeId | '';
  school: SchoolId | '';
  reads: ReadsId | '';
  fields: FieldId[];
  /** true once the person finished or skipped onboarding. */
  done: boolean;
}

export const EMPTY_PROFILE: Profile = { name: '', age: '', school: '', reads: '', fields: [], done: false };

export const AGES: ReadonlyArray<{ id: AgeId; name: string }> = [
  { id: 'u10', name: 'Under 10' }, { id: '10-13', name: '10 to 13' }, { id: '14-17', name: '14 to 17' },
  { id: '18-25', name: '18 to 25' }, { id: '26-40', name: '26 to 40' }, { id: '40+', name: 'Over 40' },
];
export const SCHOOLS: ReadonlyArray<{ id: SchoolId; name: string }> = [
  { id: 'primary', name: 'Primary school' }, { id: 'jss', name: 'Junior secondary' }, { id: 'sss', name: 'Senior secondary' },
  { id: 'uni', name: 'University or college' }, { id: 'done', name: 'I finished school' }, { id: 'little', name: 'I did not go far in school' },
];
export const READS: ReadonlyArray<{ id: ReadsId; name: string }> = [
  { id: 'well', name: 'I like to read' }, { id: 'little', name: 'I read a little' }, { id: 'listen', name: 'I like to listen and look' },
];

/** How simple Sabi should talk. Never 'deep' by default: the learner can choose that in Account. */
export function suggestedLevel(p: Pick<Profile, 'age' | 'school' | 'reads'>): 'easy' | 'normal' | 'deep' {
  if (p.age === 'u10' || p.school === 'primary' || p.school === 'little' || p.reads === 'little' || p.reads === 'listen') return 'easy';
  return 'normal';
}

/** How a class should look: more pictures for young children and for people who like to listen and look. */
export function suggestedLook(p: Pick<Profile, 'age' | 'reads'>): 'visual' | 'auto' {
  return p.reads === 'listen' || p.age === 'u10' ? 'visual' : 'auto';
}

const pick = <T extends string>(v: unknown, list: ReadonlyArray<{ id: T }>): T | '' => (list.some((x) => x.id === v) ? (v as T) : '');
/** A profile read from storage, with anything unknown dropped. */
export function cleanProfile(raw: unknown, fieldIds: readonly string[]): Profile {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    name: typeof r.name === 'string' ? r.name.slice(0, 40) : '',
    age: pick(r.age, AGES), school: pick(r.school, SCHOOLS), reads: pick(r.reads, READS),
    fields: Array.isArray(r.fields) ? (r.fields.filter((f) => fieldIds.includes(f as string)) as FieldId[]) : [],
    done: r.done === true,
  };
}
