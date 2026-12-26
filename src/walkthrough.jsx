import React, {useEffect, useState} from 'react';
import {
  activeUser, cloudSupported, connectDropbox, connectGoogle,
  getCloudSettings, prepareGoogle
} from './cloud.js';

export function Walkthrough({onFinish, onOpenCloud, onImportBook, onSignedIn}) {
  const [step, setStep] = useState(0);
  const [user, setUser] = useState(activeUser);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [googleReady, setGoogleReady] = useState(false);
  const settings = getCloudSettings();
  const cloudOk = cloudSupported();

  useEffect(() => {
    if (!cloudOk || !settings.google) return;
    let active = true;
    prepareGoogle().then(() => { if (active) setGoogleReady(true); }).catch(() => {});
    return () => { active = false; };
  }, [cloudOk, settings.google]);

  async function signInGoogle() {
    setError('');
    setBusy('google');
    try {
      await prepareGoogle();
      const signed = await connectGoogle(settings.google);
      setUser(activeUser());
      onSignedIn?.(signed);
    } catch (err) {
      setError(err.message);
    } finally { setBusy(''); }
  }

  async function signInDropbox() {
    setError('');
    setBusy('dropbox');
    try {
      await connectDropbox(settings.dropbox, {returnHash: location.hash});
    } catch (err) {
      setError(err.message);
      setBusy('');
    }
  }

  const steps = [
    {
      title: '1. Build your local library',
      body: <>
        <p>Import any <b>PDF, EPUB, DOCX, TXT, Markdown</b>, or shared <code>.marginbook</code> file. Books and reading progress stay privately in your browser’s IndexedDB storage.</p>
        <p className="muted">Nothing is uploaded to a server unless you explicitly back up, create a share link, or run optional Sarvam AI tools.</p>
      </>
    },
    {
      title: '2. Sign in with Google or Dropbox (optional)',
      body: <>
        <p>Connecting an account lets you back up books to your own cloud storage and create Google-style <b>sender-to-receiver share links</b>.</p>
        {user ? <div className="account-banner">
          <div>
            <strong>Signed in as {user.name}</strong>
            <small>{user.email || user.id} · {user.provider === 'google' ? 'Google' : 'Dropbox'}</small>
          </div>
          <span className="badge-ok">Ready</span>
        </div> : cloudOk ? <div className="stack">
          {settings.google ? <button type="button" className="primary full" disabled={Boolean(busy) || !googleReady} onClick={signInGoogle}>
            {busy === 'google' ? 'Signing in…' : googleReady ? 'Continue with Google' : 'Loading Google sign-in…'}
          </button> : <small className="muted">Google Client ID is not configured yet.</small>}
          {settings.dropbox ? <button type="button" className="outline full" disabled={Boolean(busy)} onClick={signInDropbox}>
            {busy === 'dropbox' ? 'Redirecting to Dropbox…' : 'Continue with Dropbox'}
          </button> : <small className="muted">Dropbox App Key is not configured yet.</small>}
          {(!settings.google || !settings.dropbox) && <button type="button" className="textbtn full" onClick={() => onOpenCloud?.()}>
            Open OAuth Provider Setup
          </button>}
        </div> : <p className="muted">Cloud sign-in is active when served over HTTPS or localhost.</p>}
        <details className="nested-details">
          <summary>First-time OAuth setup checklist</summary>
          <ol className="compact-list">
            <li><b>Google Drive</b>: Enable Google Drive API in Google Cloud Console, add <code>drive.file</code> scope, and add <code>{location.origin}</code> as an authorized JavaScript origin on a Web OAuth Client ID (<code>BM_GOOGLE_CLIENT_ID</code>).</li>
            <li><b>Dropbox</b>: Create an App Folder app, check <code>account_info.read</code>, <code>files.metadata.read</code>, <code>files.content.read</code>, <code>files.content.write</code>, and <code>sharing.write</code>, and register <code>{new URL('./', location.href).href}</code> as a redirect URI (<code>BM_DROPBOX_APP_KEY</code>).</li>
            <li><b>Environment</b>: Add both public IDs to <code>.env</code> locally or Vercel Project Environment Variables and redeploy.</li>
          </ol>
        </details>
        {error && <p role="alert" className="error">{error}</p>}
      </>
    },
    {
      title: '3. Pin memories & seal capsules',
      body: <>
        <p>While reading, <b>highlight any sentence</b> or tap the <b>bookmark icon</b> beside a paragraph to record a 20-second voice note or write a memory.</p>
        <p className="muted">You can also seal cross-book theme capsules that stay locked until your friend finishes a matching scene.</p>
      </>
    },
    {
      title: '4. Share from your ID to your friend’s ID',
      body: <>
        <p>Tap <b>Share book</b>, select which notes travel with the copy, enter your friend’s email or reader ID, and create a link via Google Drive, Dropbox, or a 24-hour local server link—or download a <code>.marginbook</code> file.</p>
      </>
    }
  ];

  const current = steps[step];
  const last = step === steps.length - 1;

  return <div className="walkthrough">
    <div className="walkthrough-dots" aria-label={`Step ${step + 1} of ${steps.length}`}>
      {steps.map((item, idx) => <button key={item.title} type="button"
        className={`walkthrough-dot ${idx === step ? 'active' : ''}`}
        aria-label={`Go to step ${idx + 1}`} onClick={() => setStep(idx)}/>)}
    </div>
    <h3>{current.title}</h3>
    {current.body}
    <div className="end">
      {step > 0 ? <button type="button" className="outline" onClick={() => setStep(s => s - 1)}>Back</button>
        : <button type="button" className="textbtn" onClick={() => onFinish(false)}>Skip</button>}
      {!last ? <button type="button" className="primary" onClick={() => setStep(s => s + 1)}>Next</button>
        : <>
          <button type="button" className="outline" onClick={() => onFinish(false)}>Explore shelf</button>
          <button type="button" className="primary" onClick={() => { onFinish(false); onImportBook?.(); }}>Import a book</button>
        </>}
    </div>
  </div>;
}
