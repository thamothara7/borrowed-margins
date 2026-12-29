import React, {useState} from 'react';
import {themes} from '../../shared/stories.js';
import {SARVAM_LANGUAGES, languageLabel} from '../../shared/languages.js';
import {maxAudio} from '../../shared/core.js';
import {Badge} from './ui/Badge.jsx';
import {Select} from './ui/Select.jsx';
import {Skeleton} from './ui/Skeleton.jsx';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';

const models = [
  {
    id: 'saaras',
    label: 'Transcribe, dictate & align words', model: 'Saaras v4',
    where: 'Transcribe voice capsules, dictate notes and questions, and power exact word-by-word highlight timestamps.'
  },
  {
    id: 'mayura', label: 'Translate a passage', model: 'Sarvam Translate v1',
    where: 'Parallel paragraph translation across 11 Indian languages with IndexedDB caching (plus Mayura v1 for code-mixed text).'
  },
  {
    id: 'bulbul', label: 'Listen to a scene', model: 'Bulbul v4 Flash',
    where: '48 kHz studio narration with 12 storytelling and audiobook voices plus Storyteller, Calm, and Dramatic presets.'
  },
  {
    id: 'lid', label: 'Detect book language', model: 'Language ID',
    where: 'Detects a book’s language and script on request from Book language in its shelf options so Listen and Translate pick smart defaults.'
  },
  {
    id: 'translit', label: 'Read phonetically', model: 'Transliteration',
    where: 'Toggles Tamil, Hindi, Telugu, and other Indian-script scenes into readable Roman script while keeping native audio.'
  },
  {
    id: 'clone', label: 'Narrate in a custom voice', model: 'Voice Cloning (Beta)',
    where: 'Create saved voice profiles from a short clip and choose them in the reader’s narrator menu.'
  },
  {
    id: 'vision', label: 'Scan printed or handwritten books', model: 'Sarvam Vision v1',
    where: 'Turn photographed pages and scanned PDFs into readable Markdown books during import.'
  },
  {
    id: '105b', label: 'Ask, recap & understand', model: 'Sarvam 105B (High)',
    where: 'Spoiler-free Ask the book (voice or text), Catch me up recaps, passage explanations, and theme matching.'
  }
];

function CustomVoicesManager({configured}) {
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('en-IN');
  const [file, setFile] = useState(null);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState('');

  async function loadVoices() {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/voices/list', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: '{}',
        signal: AbortSignal.timeout(15000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || 'Could not load custom voices.');
      setVoices(Array.isArray(data.voices) ? data.voices : []);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'Could not load custom voices.');
    } finally {
      setLoading(false);
    }
  }

  async function createVoice(event) {
    event.preventDefault();
    setError('');
    setStatus('');
    const cleanName = name.trim();
    if (!cleanName) { setError('Enter a name for this voice.'); return; }
    if (!file) { setError('Choose a 10–15 second reference clip.'); return; }
    if (file.size > maxAudio) { setError('Reference clip must be under 1.5 MB.'); return; }
    setCreating(true);
    try {
      const res = await fetch('/api/voices/create', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'audio/wav',
          'X-BM-Request': '1',
          'X-BM-Name': cleanName,
          'X-BM-Language': language
        },
        body: file,
        signal: AbortSignal.timeout(32000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || 'Could not create custom voice.');
      if (data.voice) {
        setVoices(prev => [data.voice, ...prev.filter(v => v.id !== data.voice.id)]);
        setLoaded(true);
      }
      setName('');
      setFile(null);
      setStatus(`Saved “${data.voice?.name || cleanName}”. Select it from the narrator menu inside any book.`);
    } catch (err) {
      setError(err.message || 'Could not create custom voice.');
    } finally {
      setCreating(false);
    }
  }

  async function removeVoice(voice) {
    if (!confirm(`Delete “${voice.name}” from Sarvam Studio?`)) return;
    setError('');
    setStatus('');
    setDeletingId(voice.id);
    try {
      const res = await fetch('/api/voices/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({voiceId: voice.id}),
        signal: AbortSignal.timeout(15000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || 'Could not delete custom voice.');
      setVoices(prev => prev.filter(v => v.id !== voice.id));
      setStatus(`Deleted “${voice.name}”.`);
    } catch (err) {
      setError(err.message || 'Could not delete custom voice.');
    } finally {
      setDeletingId('');
    }
  }

  return <details className="voice-manager" open={open} onToggle={e => {
    const next = e.currentTarget.open;
    setOpen(next);
    if (next && configured && !loaded && !loading) loadVoices();
  }}>
    <summary>Manage custom voices (Beta)</summary>
    <div className="voice-manager-body">
      <p className="muted">Upload a clear 10–15 second single-speaker clip (max 1.5 MB). Only clone voices you have permission to use.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <form className="voice-create-form" onSubmit={createVoice}>
        <div className="voice-form-row">
          <div>
            <label htmlFor="voice-name">Voice name</label>
            <input id="voice-name" maxLength={60} placeholder="e.g. Amma storytelling"
              value={name} onChange={e => setName(e.target.value)} disabled={!configured || creating}/>
          </div>
          <div>
            <label htmlFor="voice-lang">Clip language</label>
            <Select id="voice-lang" label="Clip language" value={language} disabled={!configured || creating}
              onChange={setLanguage}
              options={SARVAM_LANGUAGES.map(l => ({value: l.code, label: l.label}))}/>
          </div>
        </div>
        <div className="voice-form-actions">
          <input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm,.aac"
            aria-label="Reference audio clip"
            disabled={!configured || creating}
            onChange={e => { setFile(e.target.files?.[0] || null); setError(''); }}/>
          <button type="submit" className="primary" disabled={!configured || creating}>
            {creating ? 'Creating…' : 'Create voice'}
          </button>
        </div>
      </form>
      <div className="voice-list-head">
        <span>Saved voices</span>
        <button type="button" className="textbtn" disabled={!configured || loading} onClick={loadVoices}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {loading && !loaded && <Skeleton lines={2} label="Loading saved voices…"/>}
      {loaded && !voices.length && <p className="muted">No saved custom voices yet.</p>}
      {voices.length > 0 && <ul className="voice-list">
        {voices.map(voice => <li key={voice.id} className="voice-item">
          <div className="fill">
            <strong>{voice.name}</strong>
            <small>{voice.language ? languageLabel(voice.language) : 'Auto'} · {voice.status}</small>
          </div>
          <button type="button" className="textbtn" disabled={deletingId === voice.id} onClick={() => removeVoice(voice)}>
            {deletingId === voice.id ? 'Deleting…' : 'Delete'}
          </button>
        </li>)}
      </ul>}
    </div>
  </details>;
}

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
      {models.map(({id, label, model, where}, idx) => {
        const state = results[id];
        return <AnimatedContent key={id} delay={idx * 32} distance={8}>
        <section>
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
        </section>
        </AnimatedContent>;
      })}
    </div>
    {configured && <CustomVoicesManager configured={configured}/>}
    {!configured && <p className="muted">Add <code>SARVAM_API_KEY</code> to your backend environment (<code>.env</code> or Vercel Environment Variables) and redeploy to enable live voice transcription, cloning, OCR, and theme matching.</p>}
  </div>;
}
