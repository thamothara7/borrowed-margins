// Supported Sarvam AI Mayura v1 + Saaras v4 languages (BCP-47 codes).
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

// Curated Sarvam AI Bulbul v3 speaker voices (compatible with all 11 languages).
export const SARVAM_VOICES = [
  {id: 'shubh', label: 'Shubh (Warm)'},
  {id: 'simran', label: 'Simran (Storyteller)'},
  {id: 'ritu', label: 'Ritu (Clear)'},
  {id: 'priya', label: 'Priya (Calm)'},
  {id: 'roopa', label: 'Roopa (Expressive)'},
  {id: 'kabir', label: 'Kabir (Gentle)'},
  {id: 'aditya', label: 'Aditya (Steady)'},
  {id: 'kavya', label: 'Kavya (Bright)'},
  {id: 'shruti', label: 'Shruti (Soft)'},
  {id: 'rahul', label: 'Rahul (Deep)'}
];

export const VALID_SPEAKERS = new Set(SARVAM_VOICES.map(v => v.id));

// Prosody presets mapped to supported Bulbul v3 temperature & pace parameters.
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
  return typeof speaker === 'string' && VALID_SPEAKERS.has(speaker);
}
