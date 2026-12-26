import React, {useRef, useState} from 'react';
import {bookFileTypes, maxBookFile, readBookFile} from '../lib/import-book.js';
import {maxBookPacket, readBookPacket} from '../../shared/exchange.js';
import {parseMarkdownBlocks, paginateMarkdownBlocks} from '../../shared/markdown.js';
import {paths} from '../lib/icons.js';
import {Badge} from './ui/Badge.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';

const formats = ['PDF', 'EPUB', 'DOCX', 'TXT', 'MD', '.marginbook'];

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function cleanFileName(name = '') {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}

function fileExt(name = '') {
  const ext = name.split('.').at(-1)?.toUpperCase() || '';
  return ext === 'MD' ? 'MARKDOWN' : ext;
}

export function ImportModal({onImportBook, onImportPacket}) {
  const [tab, setTab] = useState('file'); // 'file' | 'paste'
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [pasteMode, setPasteMode] = useState('markdown'); // 'markdown' | 'text'
  const [text, setText] = useState('');
  const inputRef = useRef(null);

  const words = text.trim() ? text.trim().split(/\s+/u).length : 0;
  const minutes = words ? Math.max(1, Math.ceil(words / 160)) : 0;

  function pickFile(candidate) {
    if (!candidate) return;
    setError('');
    const isPacket = /\.marginbook$/i.test(candidate.name);
    const limit = isPacket ? maxBookPacket : maxBookFile;
    if (candidate.size > limit) {
      setError(`Choose a file under ${isPacket ? '30 MB' : '25 MB'}.`);
      return;
    }
    setFile(candidate);
  }

  async function submitFile() {
    if (!file) {
      inputRef.current?.click();
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (/\.marginbook$/i.test(file.name)) {
        const shared = readBookPacket(await file.text());
        onImportPacket(shared);
        return;
      }
      const parsed = await readBookFile(file);
      const ext = fileExt(file.name);
      onImportBook({
        title: parsed.title,
        text: parsed.text,
        author: parsed.author,
        thumbnail: parsed.thumbnail,
        sourceFormat: ext,
        precomputed: parsed.scenes ? {scenes: parsed.scenes, styles: parsed.styles} : undefined
      });
    } catch (err) {
      setError(err.message || 'Could not import this file.');
    } finally {
      setBusy(false);
    }
  }

  function submitPaste(event) {
    event.preventDefault();
    setError('');
    const cleanTitle = title.trim();
    const cleanText = text.trim();
    if (!cleanTitle) { setError('Enter a title for this book.'); return; }
    if (!cleanText) { setError('Paste some text to read.'); return; }
    try {
      if (pasteMode === 'markdown') {
        const parsed = parseMarkdownBlocks(cleanText);
        const {scenes, styles} = paginateMarkdownBlocks(parsed.blocks);
        if (!scenes.length) { setError('No readable text found.'); return; }
        onImportBook({
          title: cleanTitle,
          text: parsed.blocks.map(b => b.text).join('\n\n'),
          author: author.trim() || undefined,
          sourceFormat: 'MARKDOWN',
          precomputed: {scenes, styles}
        });
      } else {
        onImportBook({
          title: cleanTitle,
          text: cleanText,
          author: author.trim() || undefined,
          sourceFormat: 'TXT'
        });
      }
    } catch (err) {
      setError(err.message || 'Could not add pasted text.');
    }
  }

  return <div className="import-modal">
    <SegmentedControl
      label="Import method"
      value={tab}
      disabled={busy}
      onChange={next => { setTab(next); setError(''); }}
      options={[
        {value: 'file', label: 'Upload file'},
        {value: 'paste', label: 'Paste text'}
      ]}
    />

    {tab === 'file' ? <div className="import-pane">
      <input
        ref={inputRef}
        hidden
        type="file"
        accept={bookFileTypes}
        onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ''; }}
      />

      {!file ? (
        <button
          type="button"
          className={`import-dropzone ${dragging ? 'is-dragging' : ''}`}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => {
            e.preventDefault();
            setDragging(false);
            pickFile(e.dataTransfer?.files?.[0]);
          }}
        >
          <span className="import-drop-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={paths.upload}/>
            </svg>
          </span>
          <strong>{dragging ? 'Drop to select file' : 'Drop your book here, or click to browse'}</strong>
          <small>Stored locally in your browser · up to 25 MB</small>
          <div className="import-format-row" aria-hidden="true">
            {formats.map(f => <Badge key={f}>{f}</Badge>)}
          </div>
        </button>
      ) : (
        <div className="import-selected">
          <div className="import-file-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={paths.book}/>
            </svg>
          </div>
          <div className="fill">
            <strong>{cleanFileName(file.name)}</strong>
            <div className="import-file-meta">
              <Badge variant="ok">{/\.marginbook$/i.test(file.name) ? 'SHARED BOOK' : fileExt(file.name)}</Badge>
              <small>{formatBytes(file.size)}</small>
            </div>
          </div>
          <button type="button" className="textbtn" disabled={busy} onClick={() => { setFile(null); setError(''); }}>
            Change
          </button>
        </div>
      )}

      {error && <p role="alert" className="error">{error}</p>}
      <button type="button" className="primary full" disabled={busy} onClick={submitFile}>
        {busy ? 'Importing book…' : file ? 'Import & open shelf' : 'Choose a file'}
      </button>
    </div> : (
      <form className="import-pane" onSubmit={submitPaste}>
        <div className="import-paste-row">
          <div>
            <label htmlFor="paste-title">Title</label>
            <input id="paste-title" maxLength={120} placeholder="Book or chapter title"
              value={title} onChange={e => setTitle(e.target.value)}/>
          </div>
          <div>
            <label htmlFor="paste-author">Author (optional)</label>
            <input id="paste-author" maxLength={120} placeholder="Writer"
              value={author} onChange={e => setAuthor(e.target.value)}/>
          </div>
        </div>
        <div className="between import-paste-head">
          <label htmlFor="paste-body">Content</label>
          <div className="import-paste-toggle">
            <button type="button" className={`import-chip ${pasteMode === 'markdown' ? 'is-active' : ''}`}
              onClick={() => setPasteMode('markdown')}>Markdown</button>
            <button type="button" className={`import-chip ${pasteMode === 'text' ? 'is-active' : ''}`}
              onClick={() => setPasteMode('text')}>Plain text</button>
          </div>
        </div>
        <textarea id="paste-body" rows={7} maxLength={60000}
          placeholder={pasteMode === 'markdown' ? '# Chapter One\n\nPaste Markdown with **bold**, lists, or code blocks…' : 'Use blank lines between paragraphs…'}
          value={text} onChange={e => setText(e.target.value)}/>
        <small className="import-stats">
          {words ? `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'} · ~${minutes} min read` : 'Supports up to 60,000 characters'}
        </small>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" className="primary full">Add to library</button>
      </form>
    )}
  </div>;
}
