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
  }),
  'voices-list': createSarvamHandler('/api/voices/list', {
    maxBytes: 1024,
    tooLargeMessage: 'Request body is too large.',
    fallbackError: 'Custom voices are unavailable right now.'
  }),
  'voices-create': createSarvamHandler('/api/voices/create', {
    maxBytes: maxAudio,
    tooLargeMessage: 'Reference clip is too large (max 1.5 MB).',
    fallbackError: 'Could not create custom voice right now.',
    readOptions: request => ({
      name: request.headers.get('x-bm-name') || '',
      language: request.headers.get('x-bm-language') || 'en-IN'
    })
  }),
  'voices-delete': createSarvamHandler('/api/voices/delete', {
    maxBytes: 1024,
    tooLargeMessage: 'Request body is too large.',
    fallbackError: 'Could not delete custom voice right now.'
  }),
  'voices-clone': createSarvamHandler('/api/voices/clone', {
    maxBytes: 16384,
    tooLargeMessage: 'Text is too large for custom voice narration.',
    fallbackError: 'Custom voice narration is unavailable right now.'
  }),
  'ocr-parse': createSarvamHandler('/api/ocr/parse', {
    maxBytes: 4_000_000,
    tooLargeMessage: 'Scanned document is too large (max 4 MB).',
    fallbackError: 'Sarvam Vision OCR is unavailable right now.',
    readOptions: request => ({
      filename: request.headers.get('x-bm-filename') || 'scan',
      language: request.headers.get('x-bm-language') || 'indic',
      contentType: request.headers.get('x-bm-content-type') || 'printed'
    })
  }),
  'ocr-status': createSarvamHandler('/api/ocr/status', {
    maxBytes: 1024,
    tooLargeMessage: 'Request body is too large.',
    fallbackError: 'Could not check OCR status right now.'
  }),
  recap: createSarvamHandler('/api/recap', {
    maxBytes: 16384,
    tooLargeMessage: 'Excerpt is too large to recap.',
    fallbackError: 'Story recap is unavailable right now.'
  }),
  ask: createSarvamHandler('/api/ask', {
    maxBytes: 16384,
    tooLargeMessage: 'Question or excerpt is too large.',
    fallbackError: 'Could not answer that question right now.'
  }),
  'align-words': createSarvamHandler('/api/align-words', {
    maxBytes: maxAudio,
    tooLargeMessage: 'Audio clip is too large for word alignment.',
    fallbackError: 'Word alignment is unavailable right now.',
    readOptions: request => ({
      language: request.headers.get('x-bm-language') || 'unknown'
    })
  })
};

function resolveOp(request) {
  const url = new URL(request.url);
  const queryOp = url.searchParams.get('op');
  if (queryOp) return queryOp;
  const nested = /^\/api\/(voices|ocr)\/([a-z-]+)\/?$/.exec(url.pathname);
  if (nested) return `${nested[1]}-${nested[2]}`;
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
