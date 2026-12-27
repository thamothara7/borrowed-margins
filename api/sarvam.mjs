import {createSarvamHandler} from '../backend/http.mjs';
import {maxAudio} from '../shared/core.js';

export const SARVAM_ROUTES = {
  transcribe: createSarvamHandler('/api/transcribe', {
    maxBytes: maxAudio,
    tooLargeMessage: 'Audio clip is too large (max 1.5 MB).',
    fallbackError: 'Transcription unavailable right now.',
    readOptions: request => {
      const url = new URL(request.url);
      return {
        mode: request.headers.get('x-bm-mode') || url.searchParams.get('mode') || 'codemix',
        target: request.headers.get('x-bm-target') || url.searchParams.get('target') || ''
      };
    }
  }),
  translate: createSarvamHandler('/api/translate', {
    maxBytes: 16384,
    tooLargeMessage: 'Text is too large to translate.',
    fallbackError: 'Translation unavailable right now.'
  }),
  speak: createSarvamHandler('/api/speak', {
    maxBytes: 16384,
    tooLargeMessage: 'Text is too large to synthesize.',
    fallbackError: 'Speech synthesis unavailable right now.'
  }),
  'translate-and-speak': createSarvamHandler('/api/translate-and-speak', {
    maxBytes: 16384,
    tooLargeMessage: 'Text is too large to translate and speak.',
    fallbackError: 'Translation and speech unavailable right now.'
  }),
  'detect-language': createSarvamHandler('/api/detect-language', {
    maxBytes: 16384,
    tooLargeMessage: 'Text sample is too large to analyze.',
    fallbackError: 'Language detection unavailable right now.'
  }),
  transliterate: createSarvamHandler('/api/transliterate', {
    maxBytes: 16384,
    tooLargeMessage: 'Text is too large to transliterate.',
    fallbackError: 'Transliteration unavailable right now.'
  }),
  explain: createSarvamHandler('/api/explain', {
    maxBytes: 16384,
    tooLargeMessage: 'Passage is too large to explain.',
    fallbackError: 'Explanation unavailable right now.'
  }),
  theme: createSarvamHandler('/api/theme', {
    maxBytes: 8192,
    tooLargeMessage: 'Text is too large.',
    fallbackError: 'Theme suggestion unavailable right now.'
  })
};

function resolveOp(request) {
  const url = new URL(request.url);
  const queryOp = url.searchParams.get('op');
  if (queryOp) return queryOp;
  const match = /^\/api\/([a-z-]+)\/?$/.exec(url.pathname);
  return match?.[1] || '';
}

export default {
  async fetch(request, context) {
    const op = resolveOp(request);
    if (!Object.hasOwn(SARVAM_ROUTES, op)) {
      return Response.json({error: 'Unknown operation.'}, {status: 404, headers: {'Cache-Control': 'no-store'}});
    }
    return SARVAM_ROUTES[op].fetch(request, context);
  }
};
