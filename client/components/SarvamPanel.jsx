import React, {useState} from 'react';
import {themes} from '../../shared/stories.js';
import {Badge} from './ui/Badge.jsx';

const models = [
  {
    id: 'saaras',
    label: 'Saaras v4 (Speech-to-Text & Voice Translation)',
    where: 'Transcribes or translates recorded English, Tamil, Hindi, and code-mixed voice capsules directly in “Leave a note” and opened capsules.'
  },
  {
    id: 'mayura',
    label: 'Mayura v1 (Text Translation · 11 Languages)',
    where: 'Translates book scenes, margin notes, and voice transcripts between English, Tamil, Hindi, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, and Odia.'
  },
  {
    id: 'bulbul',
    label: 'Bulbul v3 (Text-to-Voice · 11 Languages)',
    where: 'Reads original or translated book scenes aloud with natural Indian voices directly inside the reader.'
  },
  {
    id: '105b',
    label: 'Sarvam 105B (Explain & Theme Matching)',
    where: 'Explains any highlighted book passage in your selected language, and matches memories or finished scenes to story themes with a verbatim quote.'
  }
];

export function SarvamPanel({configured, localCheck = false}) {
  const [results, setResults] = useState({});
  function setResult(id, result) { setResults(current => ({...current, [id]: result})); }

  async function check(id) {
    setResult(id, {pending: true});
    try {
      const response = await fetch('/api/sarvam/check/' + id, {
        method: 'POST', headers: {'X-BM-Request': '1'}, signal: AbortSignal.timeout(22000)
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setResult(id, result);
    } catch (error) { setResult(id, {error: error.message}); }
  }

  return <div className="sarvam-panel">
    <div className="between">
      <p>How Borrowed Margins uses <b>Sarvam AI</b></p>
      <Badge variant={configured ? 'ok' : 'soft'}>{configured ? 'Active' : 'Not configured'}</Badge>
    </div>
    <div className="sarvam-models">
      {models.map(({id, label, where}) => {
        const state = results[id];
        return <section key={id}>
          <h3>{label}</h3>
          <small>{where}</small>
          {localCheck && id !== 'mayura' && id !== 'bulbul' && (
            <button type="button" className="outline" disabled={!configured || state?.pending} onClick={() => check(id)}>
              {state?.pending ? 'Checking…' : 'Test ' + label.split(' (')[0]}
            </button>
          )}
          {state?.error && <p className="error" role="alert">{state.error}</p>}
          {state?.transcript && <p role="status"><b>Connected.</b> {state.transcript}</p>}
          {state?.match && <p role="status"><b>Connected.</b> {themes[state.match.theme]}<br/>“{state.match.quote}”</p>}
        </section>;
      })}
    </div>
    {!configured && <p className="muted">Add <code>SARVAM_API_KEY</code> to your backend environment (<code>.env</code> or Vercel Environment Variables) and redeploy to enable live voice transcription and theme matching.</p>}
  </div>;
}
