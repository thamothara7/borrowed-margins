import React, {useEffect, useState} from 'react';
import {bookPacket, readBookPacket} from '../../shared/exchange.js';
import {
  getCloudSettings, libraryEnabled, accountBackup, prepareGoogle, connectGoogle, connectDropbox, isConnected,
  getAccount, disconnect, hasGoogleDriveScope, listBackups, saveBackup, restoreBackup
} from '../lib/cloud.js';
import {ProfileCard} from './ui/ProfileCard.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';
import {Select} from './ui/Select.jsx';
import {Progress} from './ui/Progress.jsx';

const formatTitle = (title = '') => String(title).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || title;
const safeFileStem = (title = '') => title.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '-').slice(0, 80).trim() || 'book';
const formatBytes = bytes => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
};
const MAX_ACCOUNT_BACKUP_BYTES = 4_000_000;
const encoder = new TextEncoder();

const providers = {google: 'Google Drive', dropbox: 'Dropbox'};
const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});

function notesForBook(notes, bookId) {
  const eligible = notes.filter(note => note.box !== 'waiting' && note.anchor?.book === bookId);
  return [...new Map(eligible.map(note => [note.id, note])).values()];
}

export function CloudPanel({books, notes, initialBook, onRestore, onSignedIn}) {
  const settings = getCloudSettings();
  const [accountFiles, setAccountFiles] = useState(null);
  const [provider, setProvider] = useState(() => (
    isConnected('dropbox') || (!settings.google && settings.dropbox) ? 'dropbox' : 'google'
  ));
  const [connected, setConnected] = useState(() => isConnected(provider));
  const [googleReady, setGoogleReady] = useState(false);
  const [files, setFiles] = useState([]);
  const [cursor, setCursor] = useState();
  const [listed, setListed] = useState(false);
  const [bookId, setBook] = useState(initialBook || books[0]?.id || '');
  const [includeNotes, setIncludeNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [batch, setBatch] = useState(null); // {label, done, total}
  const [summary, setSummary] = useState(null); // {title, rows: [{name, kind: 'ok'|'skip'|'err', detail}]}
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const book = books.find(item => item.id === bookId) || books[0] || null;
  const activeBookId = book?.id || '';
  const attachments = notesForBook(notes, activeBookId);
  const name = providers[provider];
  const session = getAccount(provider);

  useEffect(() => {
    if (!settings.google) return;
    let current = true;
    setGoogleReady(false);
    prepareGoogle().then(() => { if (current) setGoogleReady(true); }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [settings.google]);

  function resetResults() {
    setFiles([]);
    setAccountFiles(null);
    setCursor(undefined);
    setListed(false);
    setBatch(null);
    setSummary(null);
    setStatus('');
    setError('');
  }

  async function operation(fn) {
    setBusy(true);
    setError('');
    setStatus('');
    setSummary(null);
    try {
      await fn();
    } catch (err) {
      setError(err?.message || 'Cloud operation failed. Please try again.');
      setConnected(isConnected(provider));
    } finally {
      setBatch(null);
      setBusy(false);
    }
  }

  async function load(next) {
    const response = await listBackups(provider, next);
    setFiles(current => next ? [...current, ...response.files] : response.files);
    setCursor(response.cursor);
    setListed(true);
  }

  async function runBackupAll(target) {
    if (!books.length) {
      setError('No books on your bookshelf to back up yet.');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
    const rows = [];
    let okCount = 0;
    let skipCount = 0;
    let errCount = 0;

    for (let i = 0; i < books.length; i++) {
      const item = books[i];
      const title = formatTitle(item.title);
      setBatch({label: `Backing up ${i + 1} of ${books.length}: ${title}`, done: i, total: books.length});
      try {
        const pkgNotes = includeNotes ? notesForBook(notes, item.id) : [];
        const raw = bookPacket(item, pkgNotes);
        const size = encoder.encode(raw).byteLength;

        if (target === 'account' && size > MAX_ACCOUNT_BACKUP_BYTES) {
          skipCount++;
          rows.push({name: title, kind: 'skip', detail: `${formatBytes(size)} exceeds 4 MB account limit — use Drive, Dropbox, or file export`});
          continue;
        }
        if (target === 'account') {
          await accountBackup(provider, {id: item.id, packet: raw});
        } else {
          await saveBackup(provider, `${safeFileStem(item.title)} ${stamp}.marginbook`, raw);
        }
        okCount++;
        rows.push({name: title, kind: 'ok', detail: formatBytes(size)});
      } catch (err) {
        errCount++;
        const msg = err?.message || 'Backup failed.';
        rows.push({name: title, kind: 'err', detail: msg});
        // Stop early on session expiry or rate limits rather than failing every remaining book.
        if (!isConnected(provider) || /session expired|reconnect|sign in|too many requests/i.test(msg)) {
          setConnected(isConnected(provider));
          for (let j = i + 1; j < books.length; j++) {
            skipCount++;
            rows.push({name: formatTitle(books[j].title), kind: 'skip', detail: 'Stopped before upload'});
          }
          break;
        }
      }
    }

    setBatch(null);
    if (target === 'account') {
      accountBackup(provider).then(res => setAccountFiles(res.files || [])).catch(() => {});
    } else {
      setListed(false);
    }
    const label = target === 'account' ? 'Account backup' : `${name} backup`;
    setSummary({title: `${label}: ${okCount} saved${skipCount ? `, ${skipCount} skipped` : ''}${errCount ? `, ${errCount} failed` : ''}`, rows});
    if (okCount === books.length) setStatus(`All ${okCount} books backed up.`);
    else if (errCount && !okCount) setError(`Could not back up books (${errCount} failed). See details below.`);
  }

  async function runRestoreAll(list, source) {
    if (!list?.length) {
      setError('No backups found to restore.');
      return;
    }
    const rows = [];
    let addedCount = 0;
    let existingCount = 0;
    let noteCount = 0;
    let errCount = 0;

    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      const title = formatTitle(file.name.replace(/\.marginbook$/i, ''));
      setBatch({label: `Restoring ${i + 1} of ${list.length}: ${title}`, done: i, total: list.length});
      try {
        const raw = source === 'account'
          ? await accountBackup(provider, {id: file.id})
          : await restoreBackup(provider, file);
        const parsed = readBookPacket(raw);
        const res = onRestore(parsed, {quiet: true});
        if (res?.added) {
          addedCount++;
          noteCount += res.newNotes || 0;
          rows.push({name: formatTitle(parsed.book.title), kind: 'ok', detail: res.newNotes ? `Restored with ${res.newNotes} notes` : 'Restored'});
        } else if (res?.newNotes) {
          existingCount++;
          noteCount += res.newNotes;
          rows.push({name: formatTitle(parsed.book.title), kind: 'ok', detail: `Added ${res.newNotes} new notes`});
        } else {
          existingCount++;
          rows.push({name: formatTitle(parsed.book.title), kind: 'skip', detail: 'Already on shelf'});
        }
      } catch (err) {
        errCount++;
        const msg = err?.message || 'Could not restore backup.';
        rows.push({name: title, kind: 'err', detail: msg});
        if (!isConnected(provider) || /session expired|reconnect|sign in|too many requests/i.test(msg)) {
          setConnected(isConnected(provider));
          for (let j = i + 1; j < list.length; j++) {
            rows.push({name: formatTitle(list[j].name), kind: 'skip', detail: 'Stopped before download'});
          }
          break;
        }
      }
    }

    setBatch(null);
    setSummary({
      title: `Restore complete: ${addedCount} added${noteCount ? `, ${noteCount} notes` : ''}${existingCount ? `, ${existingCount} already here` : ''}${errCount ? `, ${errCount} failed` : ''}`,
      rows
    });
    if (errCount && !addedCount && !existingCount) setError(`Restore failed for ${errCount} backup${errCount === 1 ? '' : 's'}. See details below.`);
  }

  return <div className="cloud-panel">
    <p>Sign in to back up books, restore snapshots, or create share links tied to your account.</p>
    <SegmentedControl
      label="Storage provider"
      value={provider}
      disabled={busy}
      onChange={id => { setProvider(id); setConnected(isConnected(id)); resetResults(); }}
      options={Object.entries(providers).map(([id, label]) => ({value: id, label}))}
    />
    {!settings[provider] && <p className="muted">{name} sign-in is currently unavailable. You can still read locally and share book files.</p>}
    {!connected && settings[provider] && <div className="stack">
      <button type="button" className="primary full"
        disabled={busy || (provider === 'google' && !googleReady)}
        onClick={() => operation(async () => {
          if (provider === 'dropbox') return connectDropbox(settings.dropbox, {returnHash: location.hash});
          const user = await connectGoogle(settings.google);
          setConnected(true);
          onSignedIn?.(user);
        })}>{busy ? 'Connecting…' : provider === 'google' && !googleReady ? 'Loading Google sign-in…' : 'Sign in with ' + name}</button>
      {provider === 'dropbox' && <button type="button" className="textbtn full" disabled={busy}
        onClick={() => operation(() => connectDropbox(settings.dropbox, {basicOnly: true, returnHash: location.hash}))}>
        Use storage-only Dropbox scopes
      </button>}
    </div>}
    {connected && <>
      <ProfileCard
        user={session?.user}
        provider={provider}
        booksCount={books.length}
        notesCount={notes.filter(n => n.box !== 'waiting').length}
        disabled={busy}
        onSignOut={() => { disconnect(provider); setConnected(false); resetResults(); }}
      />

      {provider === 'google' && !hasGoogleDriveScope(session) ? (
        <div className="stack">
          <small className="muted">Google Drive permission wasn’t checked. Account backups and capsule sync work now — enable Google Drive access (and tick the “Google Drive” checkbox) to back up or restore Drive files.</small>
          <button type="button" className="outline full" disabled={busy || !googleReady}
            onClick={() => operation(async () => {
              const user = await connectGoogle(settings.google, session?.user?.email || undefined, {requireDrive: true});
              setConnected(true);
              setStatus('Google Drive access enabled.');
              onSignedIn?.(user);
            })}>Enable Google Drive access</button>
        </div>
      ) : <>
        {book && <fieldset disabled={busy}><legend>{name} backups</legend>
          <label htmlFor="cloud-book">Book</label>
          <Select
            id="cloud-book"
            label="Book to back up"
            value={activeBookId}
            disabled={busy}
            onChange={val => { setBook(val); setIncludeNotes(false); }}
            options={books.map(item => ({value: item.id, label: formatTitle(item.title)}))}
          />
          {attachments.length > 0 && <label className="share-choice"><input type="checkbox" checked={includeNotes}
            onChange={e => setIncludeNotes(e.target.checked)}/> Include text or voice notes</label>}
          <small>Readable copy and cover are saved. Reading progress stays local.</small>
          <div className="cloud-btn-row">
            <button type="button" className="primary" onClick={() => operation(async () => {
              const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
              await saveBackup(provider, `${safeFileStem(book.title)} ${stamp}.marginbook`, bookPacket(book, includeNotes ? attachments : []));
              setStatus(`Saved "${formatTitle(book.title)}" to ${name}.`);
              setListed(false);
            })}>Back up book</button>
            {books.length > 1 && (
              <button type="button" className="outline" onClick={() => operation(() => runBackupAll('provider'))}>
                Back up all ({books.length})
              </button>
            )}
          </div>
        </fieldset>}

        <div className="cloud-btn-row">
          <button type="button" className="outline" disabled={busy} onClick={() => operation(() => load())}>
            {listed ? 'Refresh backups' : `Find ${name} backups`}
          </button>
          {listed && files.length > 1 && (
            <button type="button" className="primary" disabled={busy} onClick={() => operation(() => runRestoreAll(files, 'provider'))}>
              Restore all ({files.length})
            </button>
          )}
        </div>
      </>}

      {listed && (files.length ? <ul className="backup-list">{files.map(file => <li key={file.id}>
        <span><b>{file.name}</b>{file.modifiedTime && <small>{dateFormat.format(new Date(file.modifiedTime))}{file.size ? ` · ${formatBytes(file.size)}` : ''}</small>}</span>
        <button type="button" className="link" disabled={busy} onClick={() => operation(async () => {
          const raw = await restoreBackup(provider, file);
          onRestore(readBookPacket(raw));
        })}>Restore</button>
      </li>)}</ul> : <p className="muted">No backups found in {name}.</p>)}
      {listed && cursor && <button type="button" className="outline full" disabled={busy} onClick={() => operation(() => load(cursor))}>More backups</button>}

      {libraryEnabled() && <fieldset disabled={busy}>
        <legend>Account backups (PostgreSQL)</legend>
        <small>Fast cloud snapshots up to 4 MB per book. Larger books should use {name} or file export.</small>
        <div className="cloud-btn-row">
          {book && <button type="button" className="outline" onClick={() => operation(async () => {
            const raw = bookPacket(book, includeNotes ? attachments : []);
            const size = encoder.encode(raw).byteLength;
            if (size > MAX_ACCOUNT_BACKUP_BYTES) {
              throw Error(`"${formatTitle(book.title)}" is ${formatBytes(size)}, over the 4 MB account limit. Back it up to ${name} instead.`);
            }
            await accountBackup(provider, {id: book.id, packet: raw});
            setStatus(`Saved "${formatTitle(book.title)}" to your account.`);
          })}>Back up book</button>}
          {books.length > 1 && <button type="button" className="primary" onClick={() => operation(() => runBackupAll('account'))}>
            Back up all ({books.length})
          </button>}
        </div>
        <div className="cloud-btn-row">
          <button type="button" className="outline" onClick={() => operation(async () => {
            const result = await accountBackup(provider);
            setAccountFiles(result.files || []);
            if (result.truncated) setStatus('Showing the 100 most recent backups.');
          })}>{accountFiles ? 'Refresh account backups' : 'Find account backups'}</button>
          {accountFiles?.length > 1 && <button type="button" className="primary" onClick={() => operation(() => runRestoreAll(accountFiles, 'account'))}>
            Restore all ({accountFiles.length})
          </button>}
        </div>
        {accountFiles && (accountFiles.length ? <ul className="backup-list">{accountFiles.map(file =>
          <li key={file.id}>
            <span><b>{file.name}</b>{file.modifiedTime && <small>{dateFormat.format(new Date(file.modifiedTime))}{file.size ? ` · ${formatBytes(file.size)}` : ''}</small>}</span>
            <span className="row">
              <button type="button" className="link" onClick={() => operation(async () => {
                onRestore(readBookPacket(await accountBackup(provider, {id: file.id})));
              })}>Restore</button>
              <button type="button" className="textbtn" onClick={() => operation(async () => {
                await accountBackup(provider, {id: file.id, method: 'DELETE'});
                setAccountFiles(current => current?.filter(item => item.id !== file.id) || []);
                setStatus('Backup removed from your account.');
              })}>Delete</button>
            </span>
          </li>)}</ul> : <p className="muted">No account backups yet.</p>)}
      </fieldset>}
    </>}

    {batch && <div className="cloud-batch-progress" role="status">
      <small>{batch.label}</small>
      <Progress value={batch.done} max={batch.total} label={batch.label} size="md"/>
    </div>}
    {busy && !batch && <p role="status">Working with {name}…</p>}
    {summary && <div className="cloud-summary" role="status">
      <strong>{summary.title}</strong>
      <ul>
        {summary.rows.map((row, idx) => (
          <li key={`${row.name}-${idx}`} className={`cloud-row-${row.kind}`}>
            <span className="cloud-row-tag">{row.kind === 'ok' ? 'Done' : row.kind === 'skip' ? 'Skipped' : 'Failed'}</span>
            <span className="cloud-row-name">{row.name}</span>
            {row.detail && <small>{row.detail}</small>}
          </li>
        ))}
      </ul>
    </div>}
    {status && <p role="status" className="cloud-status">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
