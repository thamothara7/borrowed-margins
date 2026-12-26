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
