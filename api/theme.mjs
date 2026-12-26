import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/theme', {
  maxBytes: 8192,
  tooLargeMessage: 'Text is too large.',
  fallbackError: 'Theme suggestion unavailable right now.'
});
