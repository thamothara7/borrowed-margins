// Supported Sarvam AI flagship model languages (BCP-47 codes).
export const SARVAM_LANGUAGES = [
  {code: 'en-IN', label: 'English'},
  {code: 'ta-IN', label: 'Tamil (தமிழ்)'},
  {code: 'hi-IN', label: 'Hindi (हिन्दी)'},
  {code: 'te-IN', label: 'Telugu (తెలుగు)'},
  {code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)'},
  {code: 'ml-IN', label: 'Malayalam (മലയാളം)'},
  {code: 'bn-IN', label: 'Bengali (বাংলা)'},
  {code: 'mr-IN', label: 'Marathi (मराठी)'},
  {code: 'gu-IN', label: 'Gujarati (ગુજરાતી)'},
  {code: 'pa-IN', label: 'Punjabi (ਪੰਜਾਬੀ)'},
  {code: 'od-IN', label: 'Odia (ଓଡ଼ିଆ)'}
];

export const VALID_LANGUAGE_CODES = new Set(SARVAM_LANGUAGES.map(l => l.code));

export function isValidLanguageCode(code) {
  return typeof code === 'string' && VALID_LANGUAGE_CODES.has(code);
}

export function languageLabel(code) {
  return SARVAM_LANGUAGES.find(l => l.code === code)?.label || code;
}

// Curated Sarvam AI Bulbul v4 Flash audiobook & storytelling personas (verified across all languages).
export const SARVAM_VOICES = [
  {id: 'shubh_en_audiobook', label: 'Shubh (Audiobook)'},
  {id: 'simran_en_narration', label: 'Simran (Storyteller)'},
  {id: 'shubh_en_narration_gentle', label: 'Shubh (Gentle)'},
  {id: 'ishita_en_stories', label: 'Ishita (Stories)'},
  {id: 'aditi_en_stories', label: 'Aditi (Warm Stories)'},
  {id: 'chandrika_en_stories', label: 'Chandrika (Classic)'},
  {id: 'rustom_en_suspense', label: 'Rustom (Dramatic)'},
  {id: 'girish_en_documentary', label: 'Girish (Documentary)'},
  {id: 'gokul_ta_narration', label: 'Gokul (Tamil Narrator)'},
  {id: 'meenakshi_ta_narration', label: 'Meenakshi (Tamil)'},
  {id: 'roopa_hi_narration', label: 'Roopa (Hindi Narrator)'},
  {id: 'shubh_hi_stories_dramatic', label: 'Shubh (Hindi Dramatic)'}
];

const LEGACY_SPEAKER_MAP = {
  shubh: 'shubh_en_audiobook',
  simran: 'simran_en_narration',
  ritu: 'aditi_en_stories',
  priya: 'ishita_en_stories',
  roopa: 'roopa_hi_narration',
  kabir: 'shubh_en_narration_gentle',
  aditya: 'girish_en_documentary',
  kavya: 'chandrika_en_stories',
  shruti: 'meenakshi_ta_narration',
  rahul: 'rustom_en_suspense'
};

export const VALID_SPEAKERS = new Set(SARVAM_VOICES.map(v => v.id));

// Prosody presets mapped to supported Bulbul v4 Flash temperature & pace parameters.
export const SARVAM_STYLES = [
  {id: 'storyteller', label: 'Storyteller', temperature: 0.86, pace: 1.0},
  {id: 'calm', label: 'Calm', temperature: 0.45, pace: 0.93},
  {id: 'dramatic', label: 'Dramatic', temperature: 0.95, pace: 0.92}
];

export function narrationPreset(id, text = '') {
  if(id==='storyteller' && /[!?！？]/u.test(text))return {id, pace:1.03, temperature:0.93};
  if(id==='storyteller' && /…|\.\.\./u.test(text))return {id, pace:0.95, temperature:0.86};
  return SARVAM_STYLES.find(s => s.id === id) || SARVAM_STYLES[0];
}

export function isValidSpeaker(speaker) {
  return typeof speaker === 'string' && (VALID_SPEAKERS.has(speaker) || Object.hasOwn(LEGACY_SPEAKER_MAP, speaker));
}

export function resolveSpeaker(speaker, fallback = 'shubh_en_audiobook') {
  if (typeof speaker !== 'string') return fallback;
  if (VALID_SPEAKERS.has(speaker)) return speaker;
  if (Object.hasOwn(LEGACY_SPEAKER_MAP, speaker)) return LEGACY_SPEAKER_MAP[speaker];
  return fallback;
}
