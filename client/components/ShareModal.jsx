import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {bookPacket, readBookPacket} from '../../shared/exchange.js';
import {decryptPacket, encryptPacket, isEncryptedPacket} from '../../shared/crypto.js';
import {FoldSend} from './reactbits/FoldSend.jsx';
import {
  activeUser, cloudSupported, connectDropbox, connectGoogle, downloadDropboxShare,
  downloadGoogleShare, getAccount, getCloudSettings, hasGoogleDriveScope, pickGoogleSharedFile, prepareGoogle,
  shareViaDropbox, shareViaGoogle
} from '../lib/cloud.js';
import {Avatar} from './ui/Avatar.jsx';
import {Badge} from './ui/Badge.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';

const formatTitle = (title = '') => String(title).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || title;

export function mountShare(container, component, props) {
  const root = createRoot(container);
  root.render(React.createElement(component, props));
  return () => root.unmount();
}

export function ShareBook({book, notes, origin, senderName, onDownload, onSignedIn, onOpenCloud}) {
  const [selected, setSelected] = useState(() => notes);
  const [mode, setMode] = useState('person'); // 'person' | 'anyone'
  const encryptLink = true;
  const [user, setUser] = useState(activeUser);
  const [customSender, setCustomSender] = useState(senderName || '');
  const [receiverId, setReceiverId] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [link, setLink] = useState('');
  const [deliveredTo, setDeliveredTo] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [copied, setCopied] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [foldWidth, setFoldWidth] = useState(260);
  const [previewNote, setPreviewNote] = useState(null);
  const [previewPos, setPreviewPos] = useState(null);
  const foldWrapRef = useRef(null);
  const pendingShareRef = useRef(null);
  const notesPanelRef = useRef(null);
  const popoverRef = useRef(null);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || !previewPos || previewPos.placement !== 'side') return;
    const h = el.getBoundingClientRect().height;
    const maxTop = Math.max(16, window.innerHeight - h - 16);
    if (previewPos.top > maxTop) {
      setPreviewPos(prev => prev && prev.top > maxTop ? {...prev, top: maxTop} : prev);
    }
  }, [previewNote, previewPos]);

  useEffect(() => {
    const clear = () => { setPreviewNote(null); setPreviewPos(null); };
    const dlg = notesPanelRef.current?.closest('dialog');
    dlg?.addEventListener('scroll', clear, {passive: true});
    dlg?.addEventListener('close', clear);
    window.addEventListener('resize', clear);
    return () => {
      dlg?.removeEventListener('scroll', clear);
      dlg?.removeEventListener('close', clear);
      window.removeEventListener('resize', clear);
    };
  }, []);

  function showNotePreview(note, el) {
    if (!note || !el) return;
    const rect = el.getBoundingClientRect();
    const dlgRect = el.closest('dialog')?.getBoundingClientRect() || rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(320, vw - 24);
    const gap = 14;
    const estH = 220;
    let left;
    let top;
    let placement;
    if (vw - dlgRect.right >= cardW + gap + 12) {
      left = dlgRect.right + gap;
      top = Math.min(Math.max(16, rect.top - 8), vh - estH - 16);
      placement = 'side';
    } else if (dlgRect.left >= cardW + gap + 12) {
      left = dlgRect.left - cardW - gap;
      top = Math.min(Math.max(16, rect.top - 8), vh - estH - 16);
      placement = 'side';
    } else {
      left = Math.min(Math.max(12, rect.left + (rect.width - cardW) / 2), vw - cardW - 12);
      if (rect.top > estH + 24) {
        top = Math.max(12, rect.top - gap);
        placement = 'above';
      } else {
        top = Math.min(vh - 12, rect.bottom + gap);
        placement = 'below';
      }
    }
    setPreviewNote(note);
    setPreviewPos({left, top, width: cardW, placement});
  }

  function hideNotePreview() {
    setPreviewNote(null);
    setPreviewPos(null);
  }

  useEffect(() => {
    const el = foldWrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.min(460, Math.max(180, Math.round(el.clientWidth)));
      if (el.clientWidth > 0) setFoldWidth(prev => prev === next ? prev : next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [link]);

  const settings = getCloudSettings();
  const cloudOk = cloudSupported();
  const googleConnected = Boolean(getAccount('google'));
  const dropboxConnected = Boolean(getAccount('dropbox'));
  const cleanTitle = formatTitle(book.title);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (!cloudOk || !settings.google) return;
    let active = true;
    prepareGoogle().then(() => { if (active) setGoogleReady(true); }).catch(() => {});
    return () => { active = false; };
  }, [cloudOk, settings.google]);

  function resetResult() {
    setLink('');
    setDeliveredTo('');
    setExternalUrl('');
    setCopied(false);
    setError('');
  }

  function toggle(note) {
    setSelected(prev => prev.includes(note) ? prev.filter(n => n !== note) : [...prev, note]);
    resetResult();
  }

  function buildShareMeta(provider, fallbackUser) {
    const active = fallbackUser || user;
    const from = (active?.email || (active?.id && active.id !== 'google-user' ? active.id : '') || customSender || senderName || 'Reader')
      .trim().slice(0, 120);
    const fromName = (active?.name && active.name !== 'Google reader' ? active.name : customSender || senderName || '')
      .trim().slice(0, 80);
    const to = mode === 'person' ? receiverId.trim().slice(0, 120) : '';
    return {
      from,
      ...(fromName && fromName !== from ? {fromName} : {}),
      ...(to ? {to} : {}),
      provider
    };
  }

  function fileName() {
    const safeName = cleanTitle.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '-').slice(0, 80).trim() || 'book';
    const stamp = new Date().toISOString().slice(0, 16).replaceAll(':', '-');
    return `${safeName} ${stamp}.marginbook`;
  }

  async function ensureGoogle() {
    const existing = getAccount('google');
    if (existing && hasGoogleDriveScope(existing)) return existing.user;
    if (!settings.google) { onOpenCloud?.(); throw Error('Google sign-in is unavailable for this deployment.'); }
    await prepareGoogle();
    const signed = await connectGoogle(settings.google, existing?.user?.email || undefined, {requireDrive: true});
    setUser(activeUser());
    onSignedIn?.(signed);
    return signed;
  }

  async function shareGoogle() {
    setError('');
    setBusy('google');
    try {
      if (mode === 'person' && !receiverId.trim()) {
        throw Error('Enter a friend’s email, or switch to “Anyone with link”.');
      }
      const signed = await ensureGoogle();
      const meta = buildShareMeta('google', signed);
      const raw = bookPacket(book, selected, meta);
      const result = await shareViaGoogle({
        fileName: fileName(),
        title: cleanTitle,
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

  async function shareGoogleResult() {
    setError('');
    setBusy('google');
    try {
      if (mode === 'person' && !receiverId.trim()) {
        throw Error('Enter a friend’s email, or switch to “Anyone with link”.');
      }
      const signed = await ensureGoogle();
      const meta = buildShareMeta('google', signed);
      const raw = bookPacket(book, selected, meta);
      const result = await shareViaGoogle({
        fileName: fileName(),
        title: cleanTitle,
        raw,
        sender: {id: meta.from, name: meta.fromName || signed.name || ''},
        receiverEmail: meta.to || '',
        sendEmail
      });
      pendingShareRef.current = {link: result.url, externalUrl: result.driveUrl};
    } catch (err) {
      setError(err.message || 'Could not share through Google Drive.');
      throw err;
    } finally { setBusy(''); }
  }

  async function shareDropbox() {
    setError('');
    setBusy('dropbox');
    try {
      if (mode === 'person' && !receiverId.trim()) {
        throw Error('Enter a friend’s email, or switch to “Anyone with link”.');
      }
      const session = getAccount('dropbox');
      if (!session) {
        if (!settings.dropbox) { onOpenCloud?.(); throw Error('Dropbox sign-in is unavailable for this deployment.'); }
        return await connectDropbox(settings.dropbox, {returnHash: location.hash});
      }
      const meta = buildShareMeta('dropbox', session.user);
      const raw = bookPacket(book, selected, meta);
      const result = await shareViaDropbox({
        fileName: fileName(),
        title: cleanTitle,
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

  const maxShareLinkBytes = 4_000_000;

  async function uploadShareLink(raw) {
    const authSession = getAccount('google') || getAccount('dropbox');
    const provider = getAccount('google') ? 'google' : (getAccount('dropbox') ? 'dropbox' : '');
    const targetEmail = mode === 'person' ? receiverId.trim().toLowerCase() : '';
    if (targetEmail && (!authSession?.token || !provider)) {
      throw Error('Sign in with Google or Dropbox to send a book to another reader’s notifications, or switch to “Anyone with link”.');
    }
    const ownEmail = (authSession?.user?.email || user?.email || '').trim().toLowerCase();
    if (targetEmail && ownEmail && targetEmail === ownEmail) {
      throw Error('You cannot share a book with yourself.');
    }

    let body = raw;
    let keySuffix = '';
    let rawKey = '';
    if (encryptLink) {
      const encrypted = await encryptPacket(raw);
      body = encrypted.envelope;
      rawKey = encrypted.key;
      keySuffix = '&key=' + encodeURIComponent(encrypted.key);
    }
    if (new TextEncoder().encode(body).byteLength > maxShareLinkBytes) {
      throw Error('This book is too large for a one-click share link (over 4 MB even compressed). Use “Download .marginbook file” below instead.');
    }
    const senderLabel = (user?.name && user.name !== 'Google reader' ? user.name : customSender || senderName || '').trim();
    const response = await fetch('/api/shares', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BM-Request': '1',
        ...(authSession?.token && provider ? {Authorization: 'Bearer ' + authSession.token, 'X-BM-Provider': provider} : {}),
        ...(targetEmail ? {
          'X-BM-Recipient-Email': targetEmail,
          'X-BM-Book-Title': encodeURIComponent(cleanTitle),
          'X-BM-Note-Count': String(selected.length),
          ...(senderLabel ? {'X-BM-Sender-Name': encodeURIComponent(senderLabel)} : {}),
          ...(rawKey ? {'X-BM-Share-Key': rawKey} : {})
        } : {})
      },
      body,
      signal: AbortSignal.timeout(25000)
    });
    if (response.status === 413) {
      throw Error('This book is too large for a one-click share link (over 4 MB). Use “Download .marginbook file” below instead.');
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 404 && data.code === 'USER_NOT_FOUND') {
      throw Error('User not in Borrowed Margins. Switch to “Anyone with link” or download the .marginbook file to share.');
    }
    if (!response.ok) throw Error(data.error || 'Could not create a link.');
    return {link: data.url + keySuffix, externalUrl: '', deliveredTo: data.deliveredTo || ''};
  }

  async function shareRelay(asLink) {
    setError('');
    try {
      if (asLink && mode === 'person' && !receiverId.trim()) {
        throw Error('Enter a friend’s email, or switch to “Anyone with link”.');
      }
      const meta = buildShareMeta('relay');
      const raw = bookPacket(book, selected, meta);
      if (!asLink) return onDownload(raw);
      setBusy('relay');
      const result = await uploadShareLink(raw);
      setLink(result.link);
      setDeliveredTo(result.deliveredTo || '');
      setExternalUrl(result.externalUrl);
      setCopied(false);
    } catch (e) {
      setError(e.message || 'Sharing failed. Try downloading the book.');
    } finally { setBusy(''); }
  }

  async function createRelayResult() {
    setError('');
    if (mode === 'person' && !receiverId.trim()) {
      const err = Error('Enter a friend’s email, or switch to “Anyone with link”.');
      setError(err.message);
      throw err;
    }
    const meta = buildShareMeta('relay');
    const raw = bookPacket(book, selected, meta);
    setBusy('relay');
    try {
      pendingShareRef.current = await uploadShareLink(raw);
    } catch (e) {
      setError(e.message || 'Sharing failed. Try downloading the book.');
      throw e;
    } finally { setBusy(''); }
  }

  function revealPendingShare() {
    const ready = pendingShareRef.current;
    if (!ready) return;
    pendingShareRef.current = null;
    setLink(ready.link);
    setDeliveredTo(ready.deliveredTo || '');
    setExternalUrl(ready.externalUrl || '');
    setCopied(false);
  }

  // Prefer one-click server share link (Postgres/Redis) so recipients open in one click without Google Picker.
  const primaryProvider = origin ? 'relay' : googleConnected ? 'google' : dropboxConnected ? 'dropbox' : settings.google ? 'google' : settings.dropbox ? 'dropbox' : 'file';
  const mailtoHref = link
    ? `mailto:${encodeURIComponent(mode === 'person' ? receiverId.trim() : '')}?subject=${encodeURIComponent(`Read “${cleanTitle}” on Borrowed Margins`)}&body=${encodeURIComponent(`I shared “${cleanTitle}” with you on Borrowed Margins${selected.length ? ` (${selected.length} margin ${selected.length === 1 ? 'note' : 'notes'})` : ''}.\n\nOpen here:\n${link}`)}`
    : '';

  return <div className="share-dialog">
    <div className="share-book-header">
      <div>
        <strong>{cleanTitle}</strong>
        <small>{book.scenes.length} {book.scenes.length === 1 ? 'scene' : 'scenes'} · {selected.length} of {notes.length} {notes.length === 1 ? 'note' : 'notes'} attached</small>
      </div>
      {book.sourceFormat && <Badge>{book.sourceFormat}</Badge>}
    </div>

    {user ? <div className="share-sender-chip">
      <Avatar src={user.photo} name={user.name} size={32} provider={user.provider}/>
      <div className="fill">
        <strong>{user.name === 'Google reader' ? 'Signed in with Google' : user.name}</strong>
        {user.email && <small>{user.email}</small>}
      </div>
      <Badge variant="ok">Sender</Badge>
    </div> : <div className="share-field">
      <label htmlFor="share-sender-name">Your name (optional)</label>
      <input id="share-sender-name" maxLength={80} placeholder="How your friend should see you"
        value={customSender} onChange={e => { setCustomSender(e.target.value); resetResult(); }}/>
    </div>}

    <SegmentedControl
      label="Who can open this share"
      value={mode}
      disabled={Boolean(busy)}
      onChange={val => { setMode(val); resetResult(); }}
      options={[
        {value: 'person', label: 'Specific person'},
        {value: 'anyone', label: 'Anyone with link'}
      ]}
    />

    {mode === 'person' ? <div className="share-field">
      {!user && cloudOk && (
        <div className="share-signin-banner">
          <small>Sign in to deliver directly to a reader’s Notifications.</small>
          <button type="button" className="outline share-signin-btn" onClick={() => onOpenCloud?.()}>Sign in</button>
        </div>
      )}
      <label htmlFor="share-recipient">Recipient email</label>
      <input id="share-recipient" type="email" maxLength={120} placeholder="friend@example.com"
        value={receiverId} disabled={Boolean(busy)}
        onChange={e => { setReceiverId(e.target.value); resetResult(); }}/>
      {primaryProvider === 'google' && cloudOk && settings.google && <label className="share-choice">
        <input type="checkbox" checked={sendEmail} onChange={e => setSendEmail(e.target.checked)}/>
        <span>Notify by email via Google Drive</span>
      </label>}
    </div> : <p className="muted share-hint">Anyone holding this link can open a copy of the book and selected notes.</p>}

    {notes.length > 0 && <details className="share-notes-panel" ref={notesPanelRef} onToggle={hideNotePreview}>
      <summary>
        Include margin notes ({selected.length}/{notes.length})
      </summary>
      <div className="share-notes-tools">
        <button type="button" className="textbtn" onClick={() => { setSelected(notes); resetResult(); }}>Select all</button>
        <button type="button" className="textbtn" onClick={() => { setSelected([]); resetResult(); }}>Clear</button>
        <span className="share-notes-hint">Hover to preview</span>
      </div>
      <div className="share-notes-scroll" role="group" aria-label="Margin notes to include" onScroll={hideNotePreview}>
        {[...notes].sort((a, b) => (a.anchor.page - b.anchor.page) || ((a.anchor.paragraph ?? 0) - (b.anchor.paragraph ?? 0))).map(note => {
          const preview = (note.body || '').replace(/\s+/g, ' ').trim();
          const passage = (note.anchor?.line || '').replace(/\s+/g, ' ').trim();
          const isActive = previewNote?.id === note.id;
          return <label key={note.id}
            className={`share-choice share-note-row${isActive ? ' is-previewing' : ''}`}
            onMouseEnter={e => showNotePreview(note, e.currentTarget)}
            onMouseLeave={hideNotePreview}
            onFocus={e => showNotePreview(note, e.currentTarget.closest('.share-note-row') || e.currentTarget)}
            onBlur={hideNotePreview}>
            <input type="checkbox" checked={selected.includes(note)} onChange={() => toggle(note)}/>
            <span className="share-note-meta">
              <b>{note.audio ? 'Voice' : 'Text'} note · Scene {note.anchor.page + 1}</b>
              <span className="share-note-preview">{preview || (note.audio ? 'Voice recording attached' : 'No message text')}</span>
              {passage && <small className="share-note-quote">“{passage}”</small>}
            </span>
          </label>;
        })}
      </div>
      {previewNote && previewPos && (() => {
        const body = (previewNote.body || '').trim();
        const passage = (previewNote.anchor?.line || '').replace(/\s+/g, ' ').trim();
        const clippedPassage = passage.length > 420 ? passage.slice(0, 420).trimEnd() + '…' : passage;
        return <div ref={popoverRef} className={`share-note-popover is-${previewPos.placement}`} role="tooltip"
          style={{left: previewPos.left, top: previewPos.top, width: previewPos.width}}>
          <div className="share-note-popover-head">
            <strong>{previewNote.audio ? 'Voice note' : 'Text note'}</strong>
            <span>Scene {previewNote.anchor.page + 1}</span>
          </div>
          {passage && <blockquote className="share-note-popover-quote">“{clippedPassage}”</blockquote>}
          <p className="share-note-popover-body">{body || (previewNote.audio ? 'Voice recording attached' : 'No message text')}</p>
        </div>;
      })()}
    </details>}

    {!link && <div className="share-actions">
      {primaryProvider === 'relay' && (
        <div className="share-fold-wrap" ref={foldWrapRef}>
          <FoldSend
            onSend={createRelayResult}
            onSuccess={revealPendingShare}
            label="Create share link"
            pendingLabel="Creating link"
            successLabel="Link ready"
            retryLabel="Try again"
            background="var(--green)"
            color="var(--call)"
            successColor="var(--call)"
            errorColor="var(--call)"
            width={foldWidth}
            height={46}
            radius={99}
            resetDelay={700}
            disabled={Boolean(busy) && busy !== 'relay'}
          />
        </div>
      )}
      {primaryProvider === 'google' && cloudOk && settings.google && (
        <div className="share-fold-wrap" ref={foldWrapRef}>
          <FoldSend
            onSend={shareGoogleResult}
            onSuccess={revealPendingShare}
            label={googleConnected ? 'Create Drive link' : 'Sign in & share'}
            pendingLabel="Creating link"
            successLabel="Link ready"
            retryLabel="Try again"
            background="var(--green)"
            color="var(--call)"
            successColor="var(--call)"
            errorColor="var(--call)"
            width={foldWidth}
            height={46}
            radius={99}
            resetDelay={700}
            disabled={(Boolean(busy) && busy !== 'google') || (!googleConnected && !googleReady)}
          />
        </div>
      )}
      {primaryProvider === 'dropbox' && cloudOk && settings.dropbox && (
        <button type="button" className="primary full" disabled={Boolean(busy)} onClick={shareDropbox}>
          {busy === 'dropbox' ? 'Creating Dropbox link…' : dropboxConnected ? 'Create Dropbox link' : 'Sign in with Dropbox & share'}
        </button>
      )}
      {primaryProvider === 'file' && (
        <button type="button" className="primary full" disabled={Boolean(busy)} onClick={() => shareRelay(false)}>
          Download .marginbook file
        </button>
      )}

      <div className="share-secondary-row">
        {primaryProvider !== 'relay' && primaryProvider !== 'google' && cloudOk && settings.google && (
          <button type="button" className="outline" disabled={Boolean(busy) || (!googleConnected && !googleReady)} onClick={shareGoogle}>
            Google Drive
          </button>
        )}
        {primaryProvider !== 'relay' && primaryProvider !== 'dropbox' && cloudOk && settings.dropbox && (
          <button type="button" className="outline" disabled={Boolean(busy)} onClick={shareDropbox}>
            Dropbox
          </button>
        )}
        {primaryProvider !== 'file' && (
          <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => shareRelay(false)}>
            Download .marginbook file
          </button>
        )}
      </div>
    </div>}

    {link && <div className="share-result-card">
      <div className="between">
        <strong>{deliveredTo ? 'Sent to Notifications' : 'Link ready'}</strong>
        <Badge variant="ok">{deliveredTo ? deliveredTo : (mode === 'person' && receiverId.trim() ? `For ${receiverId.trim()}` : 'Anyone with link')}</Badge>
      </div>
      {deliveredTo && <small className="muted">This book now appears in their Borrowed Margins Notifications bell. You can also copy the link below.</small>}
      <input id="book-link" readOnly value={link} onFocus={event => event.target.select()}/>
      <div className="share-result-actions">
        <button type="button" className="primary fill" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied(true); }
          catch { document.getElementById('book-link')?.select(); setError('Copy the selected address.'); }
        }}>{copied ? 'Copied!' : 'Copy link'}</button>
        {canNativeShare && <button type="button" className="outline" onClick={() => {
          navigator.share({title: cleanTitle, text: `Read “${cleanTitle}” on Borrowed Margins`, url: link}).catch(() => {});
        }}>Share…</button>}
        <a className="outline link-inline" href={mailtoHref}>Email</a>
      </div>
      <div className="between share-result-foot">
        <button type="button" className="textbtn" onClick={resetResult}>Change settings</button>
        {externalUrl && <a href={externalUrl} target="_blank" rel="noreferrer">
          Open in {externalUrl.includes('dropbox') ? 'Dropbox' : 'Google Drive'}
        </a>}
      </div>
    </div>}

    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}

export function SharedBook({token, encryptionKey = '', cloudShare, onImport, onSignedIn}) {
  const [book, setBook] = useState(null);
  const [wasEncrypted, setWasEncrypted] = useState(false);
  const [error, setError] = useState('');
  const [pickerNeeded, setPickerNeeded] = useState(false);
  const [driveScopeNeeded, setDriveScopeNeeded] = useState(false);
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
      let rawText = await response.text();
      let decrypted = false;
      if (isEncryptedPacket(rawText)) {
        if (!encryptionKey) throw Error('This share is end-to-end encrypted and is missing its #key= fragment.');
        rawText = await decryptPacket(rawText, {key: encryptionKey});
        decrypted = true;
      }
      const parsed = readBookPacket(rawText);
      if (!controller.signal.aborted) {
        setWasEncrypted(decrypted);
        setBook(parsed);
      }
    }
    load().catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [token, encryptionKey, attempt]);

  useEffect(() => {
    if (!cloudShare || !account || recipientMismatch || book) return;
    if (cloudShare.kind === 'google' && !hasGoogleDriveScope(account)) {
      setDriveScopeNeeded(true);
      setError('Google Drive permission wasn’t checked. Enable Google Drive access to open this shared book.');
      return;
    }
    let cancelled = false;
    setBusy(true);
    setError('');
    setPickerNeeded(false);
    setDriveScopeNeeded(false);
    const loadCloud = cloudShare.kind === 'google'
      ? () => downloadGoogleShare(cloudShare.fileId)
      : () => downloadDropboxShare(cloudShare.url);
    loadCloud()
      .then(raw => { if (!cancelled) setBook(readBookPacket(raw)); })
      .catch(err => {
        if (cancelled) return;
        if (err.code === 'PICKER_REQUIRED') setPickerNeeded(true);
        if (err.code === 'DRIVE_SCOPE_REQUIRED') setDriveScopeNeeded(true);
        setError(err.message);
      })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [cloudShare, account, recipientMismatch, attempt, book]);

  async function signIn(provider, {requireDrive = false} = {}) {
    setError('');
    setBusy(true);
    try {
      if (provider === 'google') {
        if (!settings.google) throw Error('Google sign-in is unavailable for this deployment.');
        await prepareGoogle();
        const hint = account?.user?.email || targetRecipient || undefined;
        const user = await connectGoogle(settings.google, hint, {requireDrive});
        setAccount(getAccount('google'));
        setDriveScopeNeeded(false);
        onSignedIn?.(user);
      } else {
        if (!settings.dropbox) throw Error('Dropbox sign-in is unavailable for this deployment.');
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

  return <div className="share-dialog">
    {(meta?.from || meta?.to || cloudShare?.title) && <div className="share-identity">
      {cloudShare?.title && <p><b>{formatTitle(cloudShare.title)}</b></p>}
      {meta?.from && <small>From: <b>{meta.fromName ? `${meta.fromName} (${meta.from})` : meta.from}</b></small>}
      {meta?.to && <small>Shared with: <b>{meta.to}</b></small>}
    </div>}

    {recipientMismatch && <div className="share-warning">
      <p className="error" role="alert">This book was shared with <b>{targetRecipient}</b>, but you are signed in as <b>{signedEmail}</b>.</p>
      {cloudShare?.kind === 'google' && <button type="button" className="outline full" disabled={busy || !googleReady} onClick={() => signIn('google', {requireDrive: true})}>
        Switch Google account
      </button>}
      {cloudShare?.kind === 'dropbox' && <button type="button" className="outline full" disabled={busy} onClick={() => signIn('dropbox')}>
        Switch Dropbox account
      </button>}
    </div>}

    {cloudShare && !account && !book && <>
      <p>Sign in with {cloudShare.kind === 'google' ? 'Google' : 'Dropbox'} to verify access and open this shared book.</p>
      <button type="button" className="primary full" disabled={busy || (cloudShare.kind === 'google' && !googleReady)}
        onClick={() => signIn(cloudShare.kind, {requireDrive: cloudShare.kind === 'google'})}>
        {busy ? 'Signing in…' : `Sign in with ${cloudShare.kind === 'google' ? 'Google' : 'Dropbox'}`}
      </button>
    </>}

    {book && !recipientMismatch ? <>
      <div className="share-book-header share-book-card">
        <div className="share-book-top">
          <strong>{formatTitle(book.book.title)}</strong>
          {book.book.sourceFormat && <Badge>{book.book.sourceFormat}</Badge>}
        </div>
        <div className="share-book-meta">
          <small>{book.book.scenes.length.toLocaleString()} {book.book.scenes.length === 1 ? 'scene' : 'scenes'} · {book.notes.length} shared {book.notes.length === 1 ? 'note' : 'notes'}</small>
          {wasEncrypted && <Badge variant="ok">End-to-end encrypted</Badge>}
        </div>
      </div>
      <p className="share-import-hint">Add this copy to your bookshelf to keep reading after the link closes.</p>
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

    {driveScopeNeeded && cloudShare?.kind === 'google' && !book && (
      <button type="button" className="primary full" disabled={busy || !googleReady}
        onClick={() => signIn('google', {requireDrive: true})}>
        {busy ? 'Opening Google…' : 'Enable Google Drive access'}
      </button>
    )}

    {error && <><p className="error" role="alert">{pickerNeeded ? 'This is an older Google Drive link that requires manual download. Ask the sender for a new one-click link, or import the file below.' : error}</p>
      {!book && !pickerNeeded && !driveScopeNeeded && account && !recipientMismatch && <button className="outline full" onClick={() => setAttempt(a => a + 1)}>Try again</button>}</>}
  </div>;
}
