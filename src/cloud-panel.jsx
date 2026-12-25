import React, {useEffect, useState} from 'react';
import {bookPacket,readBookPacket} from '../dist/exchange.js';
import {
  getCloudSettings,setCloudSettings,prepareGoogle,connectGoogle,connectDropbox,isConnected,
  disconnect,listBackups,saveBackup,restoreBackup
} from './cloud.js';

const providers={google:'Google Drive',dropbox:'Dropbox'};
const dateFormat=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});

export function CloudPanel({books, notes, initialBook, onRestore}){
  const [settings,setSettings]=useState(getCloudSettings);
  const [draft,setDraft]=useState(settings);
  const [provider,setProvider]=useState(isConnected('dropbox')?'dropbox':'google');
  const [connected,setConnected]=useState(()=>isConnected(provider));
  const [googleReady,setGoogleReady]=useState(false);
  const [files,setFiles]=useState([]);
  const [cursor,setCursor]=useState();
  const [listed,setListed]=useState(false);
  const [bookId,setBook]=useState(initialBook||books[0]?.id||'');
  const [includeNotes,setIncludeNotes]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const book=books.find(item=>item.id===bookId);
  const eligible=notes.filter(note=>note.box!=='waiting' && note.anchor?.book===bookId);
  const attachments=[...new Map(eligible.map(note=>[note.id,note])).values()];
  const name=providers[provider];

  useEffect(()=>{
    if(!settings.google)return;
    let current=true;
    setGoogleReady(false);
    prepareGoogle().then(()=>{if(current)setGoogleReady(true);}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[settings.google]);

  function resetResults(){
    setFiles([]);setCursor(undefined);setListed(false);setStatus('');setError('');
  }
  async function operation(fn){
    setBusy(true);setError('');setStatus('');
    try {await fn();}
    catch(error){setError(error.message);setConnected(isConnected(provider));}
    finally{setBusy(false);}
  }
  async function load(next){
    const response=await listBackups(provider,next);
    setFiles(current=>next?[...current,...response.files]:response.files);
    setCursor(response.cursor);
    setListed(true);
  }
  return <div className="cloud-panel">
    <p>Save a copy of a book to your account, or restore a previous backup on this device.</p>
    <div className="provider-tabs" aria-label="Storage provider">
      {Object.entries(providers).map(([id,label])=><button key={id} type="button"
        className={provider===id?'primary':'outline'} aria-pressed={provider===id} disabled={busy}
        onClick={()=>{setProvider(id);setConnected(isConnected(id));resetResults();}}>{label}</button>)}
    </div>
    {!settings[provider] && <p>{name} needs a public app identifier. Open Provider configuration to add it.</p>}
    {!connected && settings[provider] && <button type="button" className="primary full"
      disabled={busy||(provider==='google'&&!googleReady)}
      onClick={()=>operation(async()=>{
        if(provider==='dropbox')return connectDropbox(settings.dropbox);
        await connectGoogle(settings.google);
        setConnected(true);
      })}>{busy?'Connecting…':provider==='google'&&!googleReady?'Loading Google sign-in…':'Connect '+name}</button>}
    {connected && <>
      <div className="between"><span>Connected to {name}</span><button type="button" className="textbtn"
        disabled={busy} onClick={()=>{disconnect(provider);setConnected(false);resetResults();}}>Disconnect</button></div>
      {book && <fieldset disabled={busy}><legend>Back up a book</legend>
        <label htmlFor="cloud-book">Book</label>
        <select id="cloud-book" value={bookId} onChange={e=>{setBook(e.target.value);setIncludeNotes(false);}}>
          {books.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        {attachments.length>0 && <label className="share-choice"><input type="checkbox" checked={includeNotes}
          onChange={e=>setIncludeNotes(e.target.checked)}/> Include {attachments.length} text or voice notes</label>}
        <small>The backup includes the readable copy and its cover. Reading progress stays on this device.</small>
        <button type="button" className="primary full" onClick={()=>operation(async()=>{
          const safeName=book.title.replace(/[\u0000-\u001f<>:"/\\|?*]/g,'-').slice(0,80).trim() || 'book';
          const stamp=new Date().toISOString().slice(0,19).replaceAll(':','-');
          await saveBackup(provider,safeName+' '+stamp+'.marginbook',bookPacket(book,includeNotes?attachments:[]));
          setStatus('Backup saved to '+name+'.');
          setListed(false);
        })}>Back up to {name}</button>
      </fieldset>}
      <button type="button" className="outline full" disabled={busy} onClick={()=>operation(()=>load())}>
        {listed?'Refresh backups':'Find backups'}
      </button>
      {listed && (files.length ? <ul className="backup-list">{files.map(file=><li key={file.id}>
        <span><b>{file.name}</b>{file.modifiedTime && <small>{dateFormat.format(new Date(file.modifiedTime))}</small>}</span>
        <button type="button" className="link" disabled={busy} onClick={()=>operation(async()=>{
          const raw=await restoreBackup(provider,file);
          onRestore(readBookPacket(raw));
        })}>Restore</button>
      </li>)}</ul> : <p>No backups found on this page.</p>)}
      {listed&&cursor&&<button type="button" className="outline full" disabled={busy} onClick={()=>operation(()=>load(cursor))}>More backups</button>}
    </>}
    <details open={!settings[provider]||undefined}>
      <summary>Provider configuration</summary>
      <form onSubmit={e=>{
        e.preventDefault();
        try {
          setSettings(setCloudSettings(draft));setConnected(isConnected(provider));resetResults();
          setStatus('Provider configuration saved on this device.');
        }catch(error){setError(error.message);}
      }}>
        <small>Enter public IDs only. <a href="https://github.com/thamothara7/borrowed-margins#connect-cloud-storage" target="_blank" rel="noreferrer">Provider setup guide</a></small>
        <label htmlFor="google-client-id">Google OAuth web client ID</label>
        <input id="google-client-id" value={draft.google} disabled={busy} onChange={e=>setDraft({...draft,google:e.target.value})}/>
        <label htmlFor="dropbox-app-key">Dropbox app key</label>
        <input id="dropbox-app-key" value={draft.dropbox} disabled={busy} onChange={e=>setDraft({...draft,dropbox:e.target.value})}/>
        <button className="outline full" disabled={busy}>Save configuration</button>
      </form>
    </details>
    {busy && <p role="status">Working with {name}…</p>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
