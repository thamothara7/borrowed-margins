import {createSarvamHandler} from '../backend/http.mjs';

export default createSarvamHandler('/api/explain', {
  maxBytes: 16384,
  tooLargeMessage: 'Passage is too large to explain.',
  fallbackError: 'Explanation unavailable right now.'
});
