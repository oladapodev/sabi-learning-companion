// Language + voice capability model. Pure functions, shared by server and tests.
// Rule: a language/gender is offered only if a provider voice explicitly lists that language
// and that gender. Nothing is silently substituted with English.

export const LANGS = [
  { code: 'en-NG', label: 'English (Nigerian accent)', native: 'English', yarn: 'en' },
  { code: 'pcm', label: 'Nigerian Pidgin', native: 'Naijá', yarn: 'pcm' },
  { code: 'yo', label: 'Yoruba', native: 'Yorùbá', yarn: 'yo' },
  { code: 'ig', label: 'Igbo', native: 'Ìgbò', yarn: 'ig' },
  { code: 'ha', label: 'Hausa', native: 'Hausa', yarn: 'ha' },
];

/** Lesson text that exists per language. Only English is written; others would need translation. */
export const REVIEWED_TEXT = { 'en-NG': true, pcm: false, yo: false, ig: false, ha: false };

/** Azure: Nigerian English only (en-NG). Male voice listed by Azure docs; verify live before claiming. */
export const AZURE_VOICES = [
  { provider: 'azure', id: 'en-NG-EzinneNeural', name: 'Ezinne', gender: 'female', languages: ['en-NG'] },
  { provider: 'azure', id: 'en-NG-AbeoNeural', name: 'Abeo', gender: 'male', languages: ['en-NG'] },
];

const LANG_ALIASES = {
  'en-NG': ['en', 'en-ng', 'english', 'nigerian english', 'en_ng'],
  pcm: ['pcm', 'pidgin', 'nigerian pidgin', 'naija'],
  yo: ['yo', 'yoruba', 'yorùbá', 'yor'],
  ig: ['ig', 'igbo', 'ìgbò', 'ibo'],
  ha: ['ha', 'hausa', 'hau'],
};
export function normLang(x) {
  const s = String(x || '').toLowerCase().trim();
  for (const [code, al] of Object.entries(LANG_ALIASES)) if (al.includes(s)) return code;
  return null;
}
export function normGender(x) {
  const s = String(x || '').toLowerCase();
  if (/^(f|female|woman)$/.test(s)) return 'female';
  if (/^(m|male|man)$/.test(s)) return 'male';
  return null;
}

/**
 * Normalise a YarnGPT /api/v1/voices payload defensively (schema not yet observed with a real key).
 * Voices without an explicit gender or language list are kept but never offered for a gender/language.
 */
export function parseYarnVoices(payload) {
  const list = Array.isArray(payload) ? payload : payload?.voices ?? payload?.data ?? [];
  return list.map((v) => {
    const id = v.name ?? v.id ?? v.voice;
    // Note: as of 2026-11-30 the live YarnGPT catalogue has no gender field, so gender stays null.
    const langsRaw = v.languages ?? v.language ?? v.langs ?? [];
    const langs = (Array.isArray(langsRaw) ? langsRaw : [langsRaw]).map((l) => normLang(typeof l === 'string' ? l : l?.code ?? l?.name)).filter(Boolean);
    return { provider: 'yarngpt', id: String(id), name: String(v.display_name ?? v.label ?? id), gender: normGender(v.gender ?? v.sex), languages: [...new Set(langs)], description: v.description ? String(v.description).slice(0, 160) : '' };
  }).filter((v) => v.id && v.id !== 'undefined');
}

/** Build the language × gender matrix shown in the UI. */
export function buildVoiceMatrix({ azure = false, yarn = null, yarnError = null, eleven = [] }) {
  // Provider preference for speaking: elevenlabs (realtime, Nigerian voice configured) > yarngpt > azure (English only).
  const catalog = [...eleven, ...(yarn ?? []), ...(azure ? AZURE_VOICES : [])];
  return LANGS.map((L) => {
    const genders = {};
    for (const g of ['female', 'male', 'unstated']) {
      const voices = catalog.filter((v) => (g === 'unstated' ? !v.gender : v.gender === g) && v.languages.includes(L.code));
      let reason = null;
      if (!voices.length) {
        if (L.code === 'en-NG' && !azure && !yarn) reason = 'No Nigerian English voice configured.';
        else if (!yarn) reason = yarnError ? `YarnGPT unavailable: ${yarnError}` : 'Needs a YarnGPT API key (not provided yet).';
        else reason = g === 'unstated' ? null : `No voice is marked ${g} for ${L.label} (the provider catalogue gives no gender; voices are listed under "gender not stated").`;
      }
      genders[g] = { available: voices.length > 0, voices: voices.map(({ provider, id, name, description }) => ({ provider, id, name, description: description ?? '' })), reason };
    }
    return {
      ...L,
      genders,
      text: REVIEWED_TEXT[L.code] ? 'reviewed' : yarn ? 'machine' : 'not-written',
      textNote: REVIEWED_TEXT[L.code] ? null : yarn ? `Experimental: lesson text is machine-translated into ${L.label} by YarnGPT and has not been reviewed by a native speaker.` : `Lesson text is not written in ${L.label} yet. Speech in this language needs either a native-speaker-reviewed translation (none yet) or experimental machine translation (unreviewed).`,
    };
  });
}
