import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/transliterate', {
  maxBytes: 16384,
  tooLargeMessage: 'Text is too large to transliterate.',
  fallbackError: 'Transliteration unavailable right now.'
});
