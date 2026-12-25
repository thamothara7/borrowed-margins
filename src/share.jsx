import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {bookPacket, readBookPacket} from '../dist/exchange.js';

export function mountShare(container, component, props) {
  const root = createRoot(container);
  root.render(React.createElement(component, props));
  return () => root.unmount();
}

export function ShareBook({book, notes, origin, onDownload}) {
  const [selected, setSelected] = useState([]);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  function toggle(note) {
    setSelected(previous => previous.includes(note) ? previous.filter(n=>n!==note) : [...previous,note]);
    setLink('');
    setCopied(false);
    setError('');
  }
  async function share(asLink) {
    setError('');
    try {
      const raw = bookPacket(book,selected);
      if (!asLink) return onDownload(raw);
      setBusy(true);
      const response = await fetch('/api/shares',{
        method:'POST', headers:{'Content-Type':'application/json','X-BM-Request':'1'},
        body:raw, signal:AbortSignal.timeout(25000)
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not create a link.');
      setLink(data.url);
    } catch (e) {
      setError(e.message || 'Sharing failed. Try downloading the book.');
    } finally { setBusy(false); }
  }
  return <>
    <p>Share <b>{book.title}</b> with a friend. Choose which notes travel with it.</p>
    {notes.length > 0 && <fieldset disabled={busy}><legend>Include your notes</legend>
      {notes.map(note=><label key={note.id} className="share-choice">
        <input type="checkbox" checked={selected.includes(note)} onChange={()=>toggle(note)}/>
        <span>{note.audio ? 'Voice' : 'Text'} note · Scene {note.anchor.page+1}<br/>{note.anchor.line}</span>
      </label>)}</fieldset>}
    <button className="primary full" onClick={()=>share(false)}>Download book</button>
    <small>Your friend can open the file using Import book.</small>
    {origin && <section>
      <p>Upload a copy for 24 hours. Anyone with the link can import it.</p>
      {['localhost','127.0.0.1'].includes(new URL(origin).hostname) &&
        <small>This address works on this computer. Use the file to share with another device.</small>}
      {link ? <>
        <label htmlFor="book-link">Book link</label>
        <input id="book-link" readOnly value={link} onFocus={event=>event.target.select()}/>
        <button className="outline full" onClick={async ()=>{
          try { await navigator.clipboard.writeText(link); setCopied(true); }
          catch { document.getElementById('book-link').select(); setError('Copy the selected address.'); }
        }}>{copied ? 'Copied' : 'Copy link'}</button>
      </> : <button className="outline full" disabled={busy} onClick={()=>share(true)}>
        {busy ? 'Creating link…' : 'Create 24-hour link'}</button>}
    </section>}
    {error && <p role="alert" className="error">{error}</p>}
  </>;
}

export function SharedBook({token, onImport}) {
  const [book,setBook] = useState(null);
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    setError('');
    async function load() {
      const response = await fetch('/api/shares/'+token,{
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])
      });
      if(response.status===404) throw Error('This link has expired or is unavailable.');
      if(!response.ok) throw Error('The reader could not retrieve this book. Try again.');
      const parsed = readBookPacket(await response.text());
      if(!controller.signal.aborted)setBook(parsed);
    }
    load().catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[token,attempt]);
  return <>
    {book ? <>
      <p><b>{book.book.title}</b></p>
      <small>{book.book.scenes.length} scenes · {book.notes.length} shared notes</small>
      <p>Add this copy to your bookshelf to keep reading after the link expires.</p>
      <button className="primary full" onClick={()=>{
        try { onImport(book); } catch(e) {setError(e.message);}
      }}>Import shared book</button>
    </> : !error && <p role="status">Opening shared book…</p>}
    {error && <><p className="error" role="alert">{error}</p>
      {!book && <button className="outline full" onClick={()=>setAttempt(a=>a+1)}>Try again</button>}</>}
  </>;
}
