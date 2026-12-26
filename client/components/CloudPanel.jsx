import React, {useEffect, useState} from 'react';
import {bookPacket,readBookPacket} from '../../shared/exchange.js';
import {
  getCloudSettings,libraryEnabled,accountBackup,prepareGoogle,connectGoogle,connectDropbox,isConnected,
  getAccount,disconnect,listBackups,saveBackup,restoreBackup
} from '../lib/cloud.js';

const providers={google:'Google Drive',dropbox:'Dropbox'};
const dateFormat=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});

export function CloudPanel({books, notes, initialBook, onRestore, onSignedIn}){
  const settings=getCloudSettings();
  const [accountFiles,setAccountFiles]=useState(null);
  const [provider,setProvider]=useState(()=>(
    isConnected('dropbox') || (!settings.google && settings.dropbox) ? 'dropbox' : 'google'
  ));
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
  const session=getAccount(provider);

  useEffect(()=>{
    if(!settings.google)return;
    let current=true;
    setGoogleReady(false);
    prepareGoogle().then(()=>{if(current)setGoogleReady(true);}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[settings.google]);

  function resetResults(){
    setFiles([]);setAccountFiles(null);setCursor(undefined);setListed(false);setStatus('');setError('');
  }
  async function operation(fn){
    setBusy(true);setError('');setStatus('');
    try {await fn();}
    catch(err){setError(err.message);setConnected(isConnected(provider));}
    finally{setBusy(false);}
  }
  async function load(next){
    const response=await listBackups(provider,next);
    setFiles(current=>next?[...current,...response.files]:response.files);
    setCursor(response.cursor);
    setListed(true);
  }
  return <div className="cloud-panel">
    <p>Sign in to back up books, restore snapshots, or create share links tied to your account.</p>
    <div className="provider-tabs" aria-label="Storage provider">
      {Object.entries(providers).map(([id,label])=><button key={id} type="button"
        className={provider===id?'primary':'outline'} aria-pressed={provider===id} disabled={busy}
        onClick={()=>{setProvider(id);setConnected(isConnected(id));resetResults();}}>{label}</button>)}
    </div>
    {!settings[provider] && <p className="muted">{name} sign-in is currently unavailable. You can still read locally and share book files.</p>}
    {!connected && settings[provider] && <div className="stack">
      <button type="button" className="primary full"
        disabled={busy||(provider==='google'&&!googleReady)}
        onClick={()=>operation(async()=>{
          if(provider==='dropbox')return connectDropbox(settings.dropbox,{returnHash:location.hash});
          const user=await connectGoogle(settings.google);
          setConnected(true);
          onSignedIn?.(user);
        })}>{busy?'Connecting…':provider==='google'&&!googleReady?'Loading Google sign-in…':'Sign in with '+name}</button>
      {provider==='dropbox' && <button type="button" className="textbtn full" disabled={busy}
        onClick={()=>operation(()=>connectDropbox(settings.dropbox,{basicOnly:true,returnHash:location.hash}))}>
        Use storage-only Dropbox scopes
      </button>}
    </div>}
    {connected && <>
      <div className="account-banner">
        <div>
          <strong>{session?.user?.name || name}</strong>
          {session?.user?.email && <small>{session.user.email}</small>}
        </div>
        <button type="button" className="textbtn" disabled={busy}
          onClick={()=>{disconnect(provider);setConnected(false);resetResults();}}>Sign out</button>
      </div>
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
      {libraryEnabled() && <fieldset disabled={busy}>
        <legend>Borrowed Margins account backups</legend>
        <small>Save the selected book and optional notes to your account. Saving again replaces its previous snapshot.</small>
        {book && <button type="button" className="outline full" onClick={()=>operation(async()=>{
          await accountBackup(provider,{id:book.id,packet:bookPacket(book,includeNotes?attachments:[])});
          setStatus('Book backed up to your account.');
        })}>Back up to account</button>}
        <button type="button" className="outline full" onClick={()=>operation(async()=>{
          const result=await accountBackup(provider);
          setAccountFiles(result.files);
          if(result.truncated)setStatus('Showing the 100 most recent backups.');
        })}>Find account backups</button>
        {accountFiles && (accountFiles.length ? <ul className="backup-list">{accountFiles.map(file=>
          <li key={file.id}>
            <span><b>{file.name}</b>{file.modifiedTime && <small>{dateFormat.format(new Date(file.modifiedTime))}</small>}</span>
            <span className="row">
              <button type="button" className="link" onClick={()=>operation(async()=>{
                onRestore(readBookPacket(await accountBackup(provider,{id:file.id})));
              })}>Restore</button>
              <button type="button" className="textbtn" onClick={()=>operation(async()=>{
                await accountBackup(provider,{id:file.id,method:'DELETE'});
                setAccountFiles(current=>current?.filter(item=>item.id!==file.id)||[]);
                setStatus('Backup removed from your account.');
              })}>Delete</button>
            </span>
          </li>)}</ul> : <p>No account backups yet.</p>)}
      </fieldset>}
    </>}
    {busy && <p role="status">Working with {name}…</p>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
