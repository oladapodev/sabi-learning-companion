import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module shared with the server
import { buildVoiceMatrix, parseYarnVoices, normLang } from '../shared/languages.mjs';

describe('language/voice matrix', () => {
  it('with only Azure: Nigerian English female+male, every other language unavailable with a reason', () => {
    const m = buildVoiceMatrix({ azure: true });
    const en = m.find((l: any) => l.code === 'en-NG');
    expect(en.genders.female.voices[0].id).toBe('en-NG-EzinneNeural');
    expect(en.genders.male.voices[0].id).toBe('en-NG-AbeoNeural');
    for (const code of ['pcm', 'yo', 'ig', 'ha']) {
      const l = m.find((x: any) => x.code === code);
      expect(l.genders.female.available).toBe(false);
      expect(l.genders.male.reason).toMatch(/YarnGPT API key/);
      expect(l.text).toBe('not-written');
    }
  });
  it('YarnGPT voices count only for languages and genders they explicitly list', () => {
    const yarn = parseYarnVoices({ voices: [
      { name: 'idera', gender: 'female', languages: ['Yoruba', 'English'] },
      { name: 'umar', gender: 'male', languages: ['ha'] },
      { name: 'mystery', languages: ['ig'] },
      { name: 'nolang', gender: 'male' },
    ] });
    const m = buildVoiceMatrix({ azure: false, yarn });
    const get = (c: string) => m.find((x: any) => x.code === c);
    expect(get('yo').genders.female.voices.map((v: any) => v.id)).toEqual(['idera']);
    expect(get('yo').genders.male.available).toBe(false);
    expect(get('ha').genders.male.voices[0].id).toBe('umar');
    expect(get('ig').genders.female.available).toBe(false); // no gender listed → not offered as female/male
    expect(get('ig').genders.unstated.voices.map((v: any) => v.id)).toEqual(['mystery']);
    expect(get('ig').genders.male.available).toBe(false);
    expect(get('pcm').genders.female.reason).toMatch(/No voice is marked female for Nigerian Pidgin/);
    expect(get('en-NG').genders.female.voices[0].id).toBe('idera');
  });
  it('configured Nigerian ElevenLabs voices are English-only and listed first', () => {
    const m = buildVoiceMatrix({ azure: true, eleven: [{ provider: 'elevenlabs', id: 'ng-female', name: 'Ifeoma', gender: 'female', languages: ['en-NG'] }] });
    expect(m.find((x: any) => x.code === 'en-NG').genders.female.voices.map((v: any) => v.provider)).toEqual(['elevenlabs', 'azure']);
    expect(m.find((x: any) => x.code === 'yo').genders.female.available).toBe(false);
  });
  it('normalises language names', () => {
    expect(normLang('Yorùbá')).toBe('yo');
    expect(normLang('Pidgin')).toBe('pcm');
    expect(normLang('French')).toBeNull();
  });
});
