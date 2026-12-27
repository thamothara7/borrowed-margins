import React, {useState} from 'react';
import {themes} from '../../shared/stories.js';
import {Badge} from './ui/Badge.jsx';

const models = [
  {
    id: 'saaras',
    label: 'Transcribe a recording', model: 'Saaras v4',
    where: 'Turn a voice capsule into text or translate its audio.'
  },
  {
    id: 'mayura', label: 'Translate a passage', model: 'Mayura v1',
    where: 'Translate scenes, notes and transcripts across 11 Indian languages.'
  },
  {
    id: 'bulbul', label: 'Listen to a scene', model: 'Bulbul v3',
    where: 'Hear the original passage or its translation read aloud.'
  },
  {
    id: 'lid', label: 'Detect book language', model: 'Language ID',
    where: 'Automatically detects an imported book’s language and script so Listen and Translate pick smart defaults.'
  },
  {
    id: 'translit', label: 'Read phonetically', model: 'Transliteration',
    where: 'Toggles Tamil, Hindi, Telugu, and other Indian-script scenes into readable Roman script while keeping native audio.'
  },
  {
    id: '105b', label: 'Understand a passage', model: 'Sarvam 105B',
    where: 'Explain selected lines or match a memory to a story theme.'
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
      <p>Reading and voice tools</p>
      <Badge variant={configured ? 'ok' : 'soft'}>{configured ? 'Active' : 'Not configured'}</Badge>
    </div>
    <div className="sarvam-models">
      {models.map(({id, label, model, where}) => {
        const state = results[id];
        return <section key={id}>
          <h3>{label}</h3><span className="model-name">{model}</span>
          <small>{where}</small>
          {localCheck && (id === 'saaras' || id === '105b') && (
            <button type="button" className="outline" disabled={!configured || state?.pending} onClick={() => check(id)}>
              {state?.pending ? 'Checking…' : 'Test ' + model}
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
