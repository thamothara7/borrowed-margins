import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/translate-and-speak', {
  maxBytes: 16384,
  tooLargeMessage: 'Text is too large to translate and speak.',
  fallbackError: 'Translation and speech unavailable right now.'
});
