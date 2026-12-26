import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {bookPacket, readBookPacket} from '../dist/exchange.js';
import {
  activeUser, cloudSupported, connectDropbox, connectGoogle, downloadDropboxShare,
  downloadGoogleShare, getAccount, getCloudSettings, pickGoogleSharedFile, prepareGoogle,
  shareViaDropbox, shareViaGoogle
} from './cloud.js';

export function mountShare(container, component, props) {
  const root = createRoot(container);
  root.render(React.createElement(component, props));
  return () => root.unmount();
}

export function ShareBook({book, notes, origin, senderName, onDownload, onSignedIn, onOpenCloud}) {
  const [selected, setSelected] = useState([]);
  const [user, setUser] = useState(activeUser);
  const [senderId, setSenderId] = useState(() => activeUser()?.id || senderName || '');
  const [receiverId, setReceiverId] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [link, setLink] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [copied, setCopied] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const settings = getCloudSettings();
  const cloudOk = cloudSupported();

  useEffect(() => {
    if (!cloudOk || !settings.google) return;
    let active = true;
    prepareGoogle().then(() => { if (active) setGoogleReady(true); }).catch(() => {});
    return () => { active = false; };
  }, [cloudOk, settings.google]);

  function toggle(note) {
    setSelected(previous => previous.includes(note) ? previous.filter(n=>n!==note) : [...previous,note]);
    setLink('');
    setExternalUrl('');
    setCopied(false);
    setError('');
  }

  function buildShareMeta(provider) {
    const from = (senderId || user?.id || senderName || 'Reader').trim().slice(0, 120);
    const fromName = (user?.name || senderName || '').trim().slice(0, 80);
    const to = receiverId.trim().slice(0, 120);
    return {
      from,
      ...(fromName && fromName !== from ? {fromName} : {}),
      ...(to ? {to} : {}),
      provider
    };
  }

  function fileName() {
    const safeName = book.title.replace(/[\u0000-\u001f<>:"/\\|?*]/g,'-').slice(0,80).trim() || 'book';
    const stamp = new Date().toISOString().slice(0,16).replaceAll(':','-');
    return `${safeName} ${stamp}.marginbook`;
  }

  async function ensureGoogle() {
    if (getAccount('google')) return getAccount('google').user;
    if (!settings.google) { onOpenCloud?.(); throw Error('Add a Google client ID in Cloud storage first.'); }
    await prepareGoogle();
    const signed = await connectGoogle(settings.google);
    setUser(activeUser());
    if (!senderId) setSenderId(signed.id || signed.email || '');
    onSignedIn?.(signed);
    return signed;
  }

  async function shareGoogle() {
    setError('');
    setBusy('google');
    try {
      const signed = await ensureGoogle();
      const meta = buildShareMeta('google');
      if (!senderId && signed.id) meta.from = signed.id;
      const raw = bookPacket(book, selected, meta);
      const result = await shareViaGoogle({
        fileName: fileName(),
        title: book.title,
        raw,
        sender: {id: meta.from, name: meta.fromName || signed.name || ''},
        receiverEmail: meta.to || '',
        sendEmail
      });
      setLink(result.url);
      setExternalUrl(result.driveUrl);
      setCopied(false);
    } catch (err) {
      setError(err.message || 'Could not share through Google Drive.');
    } finally { setBusy(''); }
  }

  async function shareDropbox() {
    setError('');
    setBusy('dropbox');
    try {
      const session = getAccount('dropbox');
      if (!session) {
        if (!settings.dropbox) { onOpenCloud?.(); throw Error('Add a Dropbox app key in Cloud storage first.'); }
        return await connectDropbox(settings.dropbox, {returnHash: location.hash});
      }
      const meta = buildShareMeta('dropbox');
      const raw = bookPacket(book, selected, meta);
      const result = await shareViaDropbox({
        fileName: fileName(),
        title: book.title,
        raw,
        sender: {id: meta.from, name: meta.fromName || session.user?.name || ''},
        receiverEmail: meta.to || ''
      });
      setLink(result.url);
      setExternalUrl(result.externalUrl);
      setCopied(false);
    } catch (err) {
      setError(err.message || 'Could not share through Dropbox.');
    } finally { setBusy(''); }
  }

  async function shareRelay(asLink) {
    setError('');
    try {
      const meta = (senderId.trim() || receiverId.trim()) ? buildShareMeta('relay') : undefined;
      const raw = bookPacket(book, selected, meta);
      if (!asLink) return onDownload(raw);
      setBusy('relay');
      const response = await fetch('/api/shares',{
        method:'POST', headers:{'Content-Type':'application/json','X-BM-Request':'1'},
        body:raw, signal:AbortSignal.timeout(25000)
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not create a link.');
      setLink(data.url);
      setExternalUrl('');
      setCopied(false);
    } catch (e) {
      setError(e.message || 'Sharing failed. Try downloading the book.');
    } finally { setBusy(''); }
  }

  return <>
    <p>Share <b>{book.title}</b> with a friend. Add your ID and the recipient’s email/ID to create a link like Google sharing.</p>
    {notes.length > 0 && <fieldset disabled={Boolean(busy)}><legend>Include your notes</legend>
      {notes.map(note=><label key={note.id} className="share-choice">
        <input type="checkbox" checked={selected.includes(note)} onChange={()=>toggle(note)}/>
        <span>{note.audio ? 'Voice' : 'Text'} note · Scene {note.anchor.page+1}<br/>{note.anchor.line}</span>
      </label>)}</fieldset>}

    <fieldset disabled={Boolean(busy)}>
      <legend>People &amp; access</legend>
      <label htmlFor="share-sender">From (your email or reader ID)</label>
      <input id="share-sender" maxLength={120} placeholder="you@example.com or nickname"
        value={senderId} onChange={e=>{setSenderId(e.target.value);setLink('');}}/>
      <label htmlFor="share-recipient">Share with (recipient email or ID, optional)</label>
      <input id="share-recipient" maxLength={120} placeholder="friend@example.com (blank = anyone with link)"
        value={receiverId} onChange={e=>{setReceiverId(e.target.value);setLink('');}}/>
      {receiverId.trim() && cloudOk && settings.google && <label className="share-choice">
        <input type="checkbox" checked={sendEmail} onChange={e=>setSendEmail(e.target.checked)}/>
        <span>Send Google Drive email notification</span>
      </label>}
    </fieldset>

    {cloudOk && (settings.google || settings.dropbox) && <div className="share-actions">
      {settings.google && <button type="button" className="primary full" disabled={Boolean(busy) || (!getAccount('google') && !googleReady)} onClick={shareGoogle}>
        {busy==='google' ? 'Creating Google Drive link…' : getAccount('google') ? 'Create Google Drive share link' : 'Sign in with Google to share link'}
      </button>}
      {settings.dropbox && <button type="button" className="outline full" disabled={Boolean(busy)} onClick={shareDropbox}>
        {busy==='dropbox' ? 'Creating Dropbox link…' : getAccount('dropbox') ? 'Create Dropbox share link' : 'Sign in with Dropbox to share link'}
      </button>}
    </div>}

    {origin && <section className="share-section">
      <button type="button" className="outline full" disabled={Boolean(busy)} onClick={()=>shareRelay(true)}>
        {busy==='relay' ? 'Creating 24-hour link…' : 'Create 24-hour server link'}
      </button>
      {['localhost','127.0.0.1'].includes(new URL(origin).hostname) &&
        <small>Server links work on this computer unless forwarded via HTTPS.</small>}
    </section>}

    <button type="button" className={cloudOk && (settings.google || settings.dropbox) ? 'outline full' : 'primary full'}
      disabled={Boolean(busy)} onClick={()=>shareRelay(false)}>Download .marginbook file</button>

    {link && <div className="share-result">
      <label htmlFor="book-link">Share link {receiverId.trim() ? `(${senderId.trim() || 'You'} → ${receiverId.trim()})` : '(anyone with link)'}</label>
      <input id="book-link" readOnly value={link} onFocus={event=>event.target.select()}/>
      <button type="button" className="primary full" onClick={async ()=>{
        try { await navigator.clipboard.writeText(link); setCopied(true); }
        catch { document.getElementById('book-link')?.select(); setError('Copy the selected address.'); }
      }}>{copied ? 'Link copied' : 'Copy share link'}</button>
      {externalUrl && <small><a href={externalUrl} target="_blank" rel="noreferrer">Open file in {externalUrl.includes('dropbox')?'Dropbox':'Google Drive'}</a></small>}
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
  </>;
}

export function SharedBook({token, cloudShare, onImport, onSignedIn}) {
  const [book, setBook] = useState(null);
  const [error, setError] = useState('');
  const [pickerNeeded, setPickerNeeded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [account, setAccount] = useState(() => cloudShare ? getAccount(cloudShare.kind) : activeUser());
  const settings = getCloudSettings();

  const meta = book?.share || cloudShare || null;
  const targetRecipient = meta?.to || '';
  const signedEmail = account?.user?.email || account?.user?.id || '';
  const recipientMismatch = Boolean(
    targetRecipient && signedEmail && targetRecipient.toLowerCase() !== signedEmail.toLowerCase()
  );

  useEffect(() => {
    if (!settings.google) return;
    let active = true;
    prepareGoogle().then(() => { if (active) setGoogleReady(true); }).catch(() => {});
    return () => { active = false; };
  }, [settings.google]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setError('');
    async function load() {
      const response = await fetch('/api/shares/' + token, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)])
      });
      if (response.status === 404) throw Error('This link has expired or is unavailable.');
      if (!response.ok) throw Error('The reader could not retrieve this book. Try again.');
      const parsed = readBookPacket(await response.text());
      if (!controller.signal.aborted) setBook(parsed);
    }
    load().catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [token, attempt]);

  useEffect(() => {
    if (!cloudShare || !account || recipientMismatch || book) return;
    let cancelled = false;
    setBusy(true);
    setError('');
    setPickerNeeded(false);
    const loadCloud = cloudShare.kind === 'google'
      ? () => downloadGoogleShare(cloudShare.fileId)
      : () => downloadDropboxShare(cloudShare.url);
    loadCloud()
      .then(raw => { if (!cancelled) setBook(readBookPacket(raw)); })
      .catch(err => {
        if (cancelled) return;
        if (err.code === 'PICKER_REQUIRED') setPickerNeeded(true);
        setError(err.message);
      })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [cloudShare, account, recipientMismatch, attempt, book]);

  async function signIn(provider) {
    setError('');
    setBusy(true);
    try {
      if (provider === 'google') {
        if (!settings.google) throw Error('Add BM_GOOGLE_CLIENT_ID in Provider configuration to open Google shares.');
        await prepareGoogle();
        const user = await connectGoogle(settings.google, targetRecipient || undefined);
        setAccount(getAccount('google'));
        onSignedIn?.(user);
      } else {
        if (!settings.dropbox) throw Error('Add BM_DROPBOX_APP_KEY in Provider configuration to open Dropbox shares.');
        await connectDropbox(settings.dropbox, {returnHash: location.hash});
      }
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }

  async function openPicker() {
    setError('');
    setBusy(true);
    try {
      const raw = await pickGoogleSharedFile(cloudShare?.name || cloudShare?.title || '');
      setBook(readBookPacket(raw));
      setPickerNeeded(false);
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }

  const driveViewUrl = cloudShare?.kind === 'google'
    ? `https://drive.google.com/file/d/${encodeURIComponent(cloudShare.fileId)}/view`
    : cloudShare?.url;

  return <>
    {(meta?.from || meta?.to || cloudShare?.title) && <div className="share-identity">
      {cloudShare?.title && <p><b>{cloudShare.title}</b></p>}
      {meta?.from && <small>From: <b>{meta.fromName ? `${meta.fromName} (${meta.from})` : meta.from}</b></small>}
      {meta?.to && <small>Shared with: <b>{meta.to}</b></small>}
    </div>}

    {recipientMismatch && <div className="share-warning">
      <p className="error" role="alert">This book was shared with <b>{targetRecipient}</b>, but you are signed in as <b>{signedEmail}</b>.</p>
      {cloudShare?.kind === 'google' && <button type="button" className="outline full" disabled={busy || !googleReady} onClick={()=>signIn('google')}>
        Switch Google account
      </button>}
      {cloudShare?.kind === 'dropbox' && <button type="button" className="outline full" disabled={busy} onClick={()=>signIn('dropbox')}>
        Switch Dropbox account
      </button>}
    </div>}

    {cloudShare && !account && !book && <>
      <p>Sign in with {cloudShare.kind === 'google' ? 'Google' : 'Dropbox'} to verify access and open this shared book.</p>
      <button type="button" className="primary full" disabled={busy || (cloudShare.kind==='google' && !googleReady)}
        onClick={()=>signIn(cloudShare.kind)}>
        {busy ? 'Signing in…' : `Sign in with ${cloudShare.kind === 'google' ? 'Google' : 'Dropbox'}`}
      </button>
    </>}

    {book && !recipientMismatch ? <>
      <p><b>{book.book.title}</b></p>
      <small>{book.book.scenes.length} scenes · {book.notes.length} shared notes</small>
      <p>Add this copy to your bookshelf to keep reading after the link closes.</p>
      <button className="primary full" onClick={() => {
        try { onImport(book); } catch (e) { setError(e.message); }
      }}>Import shared book</button>
    </> : busy && <p role="status">Opening shared book…</p>}

    {!book && token && !error && <p role="status">Opening shared book…</p>}

    {pickerNeeded && <>
      {settings.googleApiKey && <button type="button" className="primary full" disabled={busy} onClick={openPicker}>
        Select file in Google Picker
      </button>}
      {driveViewUrl && <a className="outline full link-btn" href={driveViewUrl} target="_blank" rel="noreferrer">
        Open in Google Drive &amp; download .marginbook
      </a>}
      <label className="outline full link-btn" htmlFor="share-fallback-file">
        Import downloaded .marginbook file
        <input hidden id="share-fallback-file" type="file" accept=".marginbook,application/json" onChange={async event => {
          const file = event.target.files?.[0];
          if (!file) return;
          try { setBook(readBookPacket(await file.text())); setError(''); setPickerNeeded(false); }
          catch (err) { setError(err.message); }
        }}/>
      </label>
    </>}

    {error && <><p className="error" role="alert">{error}</p>
      {!book && !pickerNeeded && account && !recipientMismatch && <button className="outline full" onClick={()=>setAttempt(a=>a+1)}>Try again</button>}</>}
  </>;
}
