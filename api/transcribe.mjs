import {createSarvamHandler} from '../backend/http.mjs';
import {maxAudio} from '../shared/core.js';

export default createSarvamHandler('/api/transcribe', {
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
});
