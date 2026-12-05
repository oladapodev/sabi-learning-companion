// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { suggestedLevel, suggestedLook, cleanProfile, EMPTY_PROFILE } from '../src/lib/profile';
import { FIELD_IDS } from '../shared/fields.mjs';

describe('learner profile', () => {
  const base = { age: '' as const, school: '' as const, reads: '' as const };
  it('suggests a simple level for young children and people who read little', () => {
    expect(suggestedLevel(base)).toBe('normal');
    expect(suggestedLevel({ ...base, age: 'u10' })).toBe('easy');
    expect(suggestedLevel({ ...base, school: 'primary' })).toBe('easy');
    expect(suggestedLevel({ ...base, school: 'little' })).toBe('easy');
    expect(suggestedLevel({ ...base, reads: 'little' })).toBe('easy');
    expect(suggestedLevel({ ...base, reads: 'listen' })).toBe('easy');
    expect(suggestedLevel({ age: '26-40', school: 'uni', reads: 'well' })).toBe('normal');
  });
  it('never suggests deep', () => {
    for (const age of ['u10', '10-13', '14-17', '18-25', '26-40', '40+', ''] as const)
      for (const school of ['primary', 'jss', 'sss', 'uni', 'done', 'little', ''] as const)
        for (const reads of ['well', 'little', 'listen', ''] as const) expect(suggestedLevel({ age, school, reads })).not.toBe('deep');
  });
  it('suggests pictures for listeners and young children', () => {
    expect(suggestedLook({ age: '', reads: '' })).toBe('auto');
    expect(suggestedLook({ age: '', reads: 'listen' })).toBe('visual');
    expect(suggestedLook({ age: 'u10', reads: 'well' })).toBe('visual');
    expect(suggestedLook({ age: '40+', reads: 'little' })).toBe('auto');
  });
  it('cleans what it reads from storage', () => {
    expect(cleanProfile(undefined, FIELD_IDS)).toEqual(EMPTY_PROFILE);
    expect(cleanProfile({ name: 'Ada', age: 'x', school: 'jss', reads: 'well', fields: ['maths', 'nope'], done: true }, FIELD_IDS))
      .toEqual({ name: 'Ada', age: '', school: 'jss', reads: 'well', fields: ['maths'], done: true });
  });
});
