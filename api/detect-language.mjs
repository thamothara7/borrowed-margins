import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/detect-language', {
  maxBytes: 16384,
  tooLargeMessage: 'Text sample is too large to analyze.',
  fallbackError: 'Language detection unavailable right now.'
});
