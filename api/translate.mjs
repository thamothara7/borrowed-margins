import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/translate', {
  maxBytes: 16384,
  tooLargeMessage: 'Text is too large to translate.',
  fallbackError: 'Translation unavailable right now.'
});
