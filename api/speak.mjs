import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/speak', {
  maxBytes: 16384,
  tooLargeMessage: 'Text is too large to synthesize.',
  fallbackError: 'Speech synthesis unavailable right now.'
});
