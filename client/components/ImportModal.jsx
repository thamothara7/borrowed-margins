import React, {useRef, useState} from 'react';
import {bookFileTypes, maxBookFile, readBookFile} from '../lib/import-book.js';
import {maxBookPacket, readBookPacket} from '../../shared/exchange.js';
import {parseMarkdownBlocks, paginateMarkdownBlocks} from '../../shared/markdown.js';
import {SARVAM_LANGUAGES} from '../../shared/languages.js';
import {paths} from '../lib/icons.js';
import {Badge} from './ui/Badge.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';
import {Select} from './ui/Select.jsx';
import {Skeleton} from './ui/Skeleton.jsx';

const formats = ['PDF', 'EPUB', 'DOCX', 'TXT', 'MD', 'Scan / OCR', '.marginbook'];
const ocrAccept = `${bookFileTypes},.png,.jpg,.jpeg,.webp`;
const maxOcrFile = 4_000_000;
const isImageFile = f => Boolean(f && (/\.(png|jpe?g|webp)$/i.test(f.name) || /^image\/(png|jpeg|webp)$/i.test(f.type)));
const isPdfFile = f => Boolean(f && (/\.pdf$/i.test(f.name) || f.type === 'application/pdf'));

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

export function ImportModal({onImportBook, onImportPacket, aiEnabled = false}) {
  const [tab, setTab] = useState('file'); // 'file' | 'paste'
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [useOcr, setUseOcr] = useState(false);
  const [ocrLang, setOcrLang] = useState('indic');
  const [ocrType, setOcrType] = useState('printed');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [pasteMode, setPasteMode] = useState('markdown'); // 'markdown' | 'text'
  const [text, setText] = useState('');
  const inputRef = useRef(null);

  const words = text.trim() ? text.trim().split(/\s+/u).length : 0;
  const minutes = words ? Math.max(1, Math.ceil(words / 160)) : 0;
  const imageSelected = isImageFile(file);
  const pdfSelected = isPdfFile(file);
  const showOcrControls = aiEnabled && (imageSelected || (pdfSelected && useOcr));

  function pickFile(candidate) {
    if (!candidate) return;
    setError('');
    setStatus('');
    if (isImageFile(candidate)) {
      if (!aiEnabled) {
        setError('Configure SARVAM_API_KEY on the backend to import scanned page images with Sarvam Vision OCR.');
        return;
      }
      if (candidate.size > maxOcrFile) {
        setError('Scanned images for Sarvam Vision OCR must be under 4 MB.');
        return;
      }
      setUseOcr(true);
      setFile(candidate);
      return;
    }
    const isPacket = /\.marginbook$/i.test(candidate.name);
    const limit = isPacket ? maxBookPacket : maxBookFile;
    if (candidate.size > limit) {
      setError(`Choose a file under ${isPacket ? '30 MB' : '25 MB'}.`);
      return;
    }
    setUseOcr(false);
    setFile(candidate);
  }

  async function importWithVisionOcr(targetFile) {
    if (targetFile.size > maxOcrFile) {
      throw Error('Sarvam Vision OCR supports files up to 4 MB.');
    }
    setStatus('Uploading scan to Sarvam Vision…');
    const mime = targetFile.type || (isPdfFile(targetFile) ? 'application/pdf' : 'image/png');
    const startRes = await fetch('/api/ocr/parse', {
      method: 'POST',
      headers: {
        'Content-Type': mime,
        'X-BM-Request': '1',
        'X-BM-Filename': targetFile.name,
        'X-BM-Language': ocrLang,
        'X-BM-Content-Type': ocrType
      },
      body: targetFile,
      signal: AbortSignal.timeout(32000)
    });
    const startData = await startRes.json().catch(() => ({}));
    if (!startRes.ok) throw Error(startData.error || 'Could not start Sarvam Vision OCR.');
    const jobId = startData.jobId;
    if (!jobId) throw Error('Sarvam Vision did not return a job ID.');

    const deadline = Date.now() + 65000;
    let extracted = '';
    while (Date.now() < deadline) {
      setStatus('Scanning pages with Sarvam Vision…');
      await new Promise(resolve => setTimeout(resolve, 2000));
      const pollRes = await fetch('/api/ocr/status', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({jobId}),
        signal: AbortSignal.timeout(25000)
      });
      const pollData = await pollRes.json().catch(() => ({}));
      if (!pollRes.ok) throw Error(pollData.error || 'Could not check OCR status.');
      const state = String(pollData.status || '').toLowerCase();
      if (state === 'failed' || state === 'rejected') {
        throw Error('Sarvam Vision could not read this scan. Try a clearer image or PDF.');
      }
      if (state === 'completed' || state === 'partially_completed') {
        extracted = String(pollData.text || '').trim();
        break;
      }
    }
    if (!extracted) {
      throw Error('No readable text came back from Sarvam Vision yet. Try again with a shorter scan.');
    }
    const parsedMd = parseMarkdownBlocks(extracted);
    const {scenes, styles} = paginateMarkdownBlocks(parsedMd.blocks);
    if (!scenes.length) throw Error('No readable paragraphs found in the OCR result.');
    onImportBook({
      title: cleanFileName(targetFile.name),
      text: parsedMd.blocks.map(b => b.text).join('\n\n'),
      sourceFormat: 'OCR',
      precomputed: {scenes, styles}
    });
  }

  async function submitFile() {
    if (!file) {
      inputRef.current?.click();
      return;
    }
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (/\.marginbook$/i.test(file.name)) {
        const shared = readBookPacket(await file.text());
        onImportPacket(shared);
        return;
      }
      if (imageSelected || (pdfSelected && useOcr)) {
        await importWithVisionOcr(file);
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
        precomputed: parsed.scenes ? {scenes: parsed.scenes, styles: parsed.styles, chapters: parsed.chapters} : undefined
      });
    } catch (err) {
      const msg = err.message || 'Could not import this file.';
      setError(msg);
      if (aiEnabled && pdfSelected && !useOcr && file.size <= maxOcrFile && /no readable text|scanned|empty/i.test(msg)) {
        setUseOcr(true);
      }
    } finally {
      setBusy(false);
      setStatus('');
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
      onChange={next => { setTab(next); setError(''); setStatus(''); }}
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
        accept={aiEnabled ? ocrAccept : bookFileTypes}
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
          <small>Stored locally in your browser · up to 25 MB{aiEnabled ? ' (4 MB for OCR scans)' : ''}</small>
          <div className="import-format-row" aria-hidden="true">
            {formats.filter(f => aiEnabled || f !== 'Scan / OCR').map(f => <Badge key={f}>{f}</Badge>)}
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
              <Badge variant="ok">{/\.marginbook$/i.test(file.name) ? 'SHARED BOOK' : imageSelected ? 'OCR SCAN' : fileExt(file.name)}</Badge>
              <small>{formatBytes(file.size)}</small>
            </div>
          </div>
          <button type="button" className="textbtn" disabled={busy} onClick={() => { setFile(null); setUseOcr(false); setError(''); setStatus(''); }}>
            Change
          </button>
        </div>
      )}

      {aiEnabled && pdfSelected && file.size <= maxOcrFile && (
        <label className="ocr-checkbox">
          <input type="checkbox" checked={useOcr} disabled={busy} onChange={e => setUseOcr(e.target.checked)}/>
          <span>Use Sarvam Vision OCR (for scanned PDFs)</span>
        </label>
      )}

      {showOcrControls && (
        <div className="ocr-options">
          <div>
            <label htmlFor="ocr-lang">Scan language</label>
            <Select id="ocr-lang" label="Scan language" value={ocrLang} disabled={busy}
              onChange={setOcrLang}
              options={[
                {value: 'indic', label: 'Auto (Indic & English)'},
                ...SARVAM_LANGUAGES.map(l => ({value: l.code, label: l.label}))
              ]}/>
          </div>
          <div>
            <label>Text style</label>
            <SegmentedControl
              label="OCR text style"
              value={ocrType}
              disabled={busy}
              onChange={setOcrType}
              options={[
                {value: 'printed', label: 'Printed'},
                {value: 'handwritten', label: 'Handwritten'}
              ]}
            />
          </div>
        </div>
      )}

      {status && <p role="status" className="muted">{status}</p>}
      {busy && showOcrControls && <Skeleton lines={2} label="Scanning document pages…"/>}
      {error && <p role="alert" className="error">{error}</p>}
      <button type="button" className="primary full" disabled={busy} onClick={submitFile}>
        {busy ? (showOcrControls ? 'Scanning with Sarvam Vision…' : 'Importing book…')
          : file ? (showOcrControls ? 'Scan & import book' : 'Import & open shelf')
          : 'Choose a file'}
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
