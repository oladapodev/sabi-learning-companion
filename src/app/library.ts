import { pointsOf } from '../engine/classModel';
/** Saved classes and replays as one library. Pure helpers, so they are unit tested. */
import { FIELD_IDS, type FieldId } from '../../shared/fields.mjs';
import type { SavedBeat } from '../engine/recorder';

export interface LibraryInput { id: string; title: string; lessonId: string; createdAt: number; updatedAt?: number; duration: number; events: number; generatedBeats?: SavedBeat[]; field?: FieldId | null }
export interface LibraryItem {
  id: string; title: string; when: number;
  /** 'class' = a class Sabi made from a question (opens as notes); 'replay' = a recorded guided lesson. */
  kind: 'class' | 'replay';
  field: FieldId | null; notes: number; explanations: number;
  /** Replay length in ms, or 0 when there is nothing to play. */
  duration: number;
}

export function toItem(s: LibraryInput): LibraryItem {
  const beats = s.generatedBeats ?? [];
  const kind = s.lessonId === 'explore' || beats.length ? 'class' : 'replay';
  const field = s.field && (FIELD_IDS as string[]).includes(s.field) ? s.field : s.lessonId !== 'explore' ? 'business' : null;
  return {
    id: s.id, title: s.title || 'Untitled class', when: s.updatedAt ?? s.createdAt, kind, field,
    notes: beats.reduce((n, b) => n + (b.beat?.notes?.length ?? 0) + (b.beat?.nodes ?? []).reduce((m, node) => m + pointsOf(node).length, 0), 0), explanations: beats.length,
    duration: s.events > 2 ? s.duration : 0,
  };
}

/** A class with no explanations and no notes is a failed start: it is not listed anywhere. */
export const isEmptyClass = (i: LibraryItem) => i.kind === 'class' && i.explanations === 0 && i.notes === 0;
/** Saved sessions as library items, without failed starts. */
export const visibleItems = (list: LibraryInput[]) => list.map(toItem).filter((i) => !isEmptyClass(i));

/** Search by title words (any order, any case) and filter by field ('all' = every field). */
export function filterItems(items: LibraryItem[], query: string, field: FieldId | 'all'): LibraryItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => (field === 'all' || i.field === field) && words.every((w) => i.title.toLowerCase().includes(w)));
}

/** Fields that have at least one item, in the standard order. */
export const fieldsIn = (items: LibraryItem[]) => FIELD_IDS.filter((f) => items.some((i) => i.field === f));

/** "6 notes · 4 explanations" or "Guided lesson" */
export function countsText(i: LibraryItem): string {
  if (i.kind === 'replay') return 'Guided lesson';
  const parts = [];
  if (i.notes) parts.push(`${i.notes} ${i.notes === 1 ? 'note' : 'notes'}`);
  parts.push(`${i.explanations} ${i.explanations === 1 ? 'explanation' : 'explanations'}`);
  return parts.join(' · ');
}
