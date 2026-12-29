import {seed} from '../../shared/core.js';

const requestValue=request=>new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

function record(value){
  return value && typeof value==='object' && !Array.isArray(value);
}

// Apply only this tab's edits to the latest committed values. In particular,
// editing one field must not recreate a record that another tab has removed.
function mergeEdits(base, local, current){
  if(base===local)return current;
  if(local===undefined)return undefined;
  if(base!==undefined && current===undefined)return undefined;
  if(record(local) && (!base || record(base))){
    const merged={...current};
    for(const key of new Set([...Object.keys(base||{}),...Object.keys(local)])){
      const value=mergeEdits(base?.[key],local[key],current?.[key]);
      if(value===undefined)delete merged[key];
      else merged[key]=value;
    }
    return merged;
  }
  if(Array.isArray(local) && JSON.stringify(local)===JSON.stringify(base))return current;
  return local;
}

function mergeNotes(base, local, current){
  const key=note=>note.id+':'+(note.box==='outgoing'?'out':'in');
  const before=new Map(base.map(note=>[key(note),note]));
  const next=new Map(local.map(note=>[key(note),note]));
  const merged=[];
  const stored=new Set();
  for(const note of current){
    const id=key(note);
    stored.add(id);
    if(!before.has(id) && !next.has(id))merged.push(note);
    else if(next.has(id))merged.push(mergeEdits(before.get(id),next.get(id),note));
  }
  for(const [id,note] of next)if(!before.has(id) && !stored.has(id))merged.push(note);
  return merged;
}

function mergePersonalNotes(base=[], local=[], current=[]){
  const key=note=>note.id;
  const before=new Map(base.filter(Boolean).map(note=>[key(note),note]));
  const next=new Map(local.filter(Boolean).map(note=>[key(note),note]));
  const merged=[];
  const stored=new Set();
  for(const note of current){
    if(!note?.id)continue;
    const id=key(note);
    stored.add(id);
    if(!before.has(id) && !next.has(id))merged.push(note);
    else if(next.has(id)){
      const localNote=next.get(id);
      const baseNote=before.get(id);
      if(JSON.stringify(localNote)===JSON.stringify(baseNote))merged.push(note);
      else if((localNote.updatedAt||0)>=(note.updatedAt||0))merged.push(localNote);
      else merged.push(note);
    }
  }
  for(const [id,note] of next)if(!before.has(id) && !stored.has(id))merged.push(note);
  return merged;
}

function mergePendingDeletes(base=[], local=[], current=[]){
  const key=entry=>entry.id+':'+(entry.box==='out'?'out':'in');
  const before=new Set(base.filter(Boolean).map(key));
  const next=new Set(local.filter(Boolean).map(key));
  const merged=[];
  const seen=new Set();
  for(const entry of current){
    if(!entry?.id)continue;
    const id=key(entry);
    // Removed locally (flushed to server) -> do not re-add from stale snapshot.
    if(before.has(id) && !next.has(id))continue;
    if(!seen.has(id)){seen.add(id);merged.push(entry);}
  }
  for(const entry of local){
    if(!entry?.id)continue;
    const id=key(entry);
    if(!seen.has(id)){seen.add(id);merged.push(entry);}
  }
  return merged;
}

function asMetadata(state){
  const {books,...other}=state;
  return {...other,bookOrder:books.map(book=>book.id)};
}

export async function openLibrary(){
  const request=indexedDB.open('borrowed-margins',2);
  request.onupgradeneeded=()=>{
    const db=request.result;
    if(!db.objectStoreNames.contains('shelf'))db.createObjectStore('shelf');
    if(!db.objectStoreNames.contains('books'))db.createObjectStore('books',{keyPath:'id'});
  };
  const db=await requestValue(request);
  db.onversionchange=()=>db.close();
  const tx=db.transaction(['shelf','books']);
  const [metadata,stored]=await Promise.all([
    requestValue(tx.objectStore('shelf').get('state')),
    requestValue(tx.objectStore('books').getAll())
  ]);
  const records=new Map(stored.map(book=>[book.id,book]));
  let initial;
  if(metadata){
    const {bookOrder,...state}=metadata;
    initial=Array.isArray(bookOrder)
      ? {...state,books:bookOrder.flatMap(id=>records.has(id)?[records.get(id)]:[])}
      : state;
  }
  // The UI owns mutable note and preference objects. Keep a separate baseline
  // for this tab; book contents are replaced immutably and can stay shared.
  let baseline=structuredClone(asMetadata({...seed(),...initial}));
  let alignedRevision=initial?.rev||0;
  let saved=new Map((initial?.books||[]).map(book=>[book.id,book]));

  function write(state,{reset=false}={}){
    const local=asMetadata(state);
    const next=new Map(state.books.map(book=>[book.id,book]));
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['shelf','books'],'readwrite');
      const shelf=tx.objectStore('shelf');
      const store=tx.objectStore('books');
      const previous=shelf.get('state');
      let nextAlignedRevision;
      previous.onsuccess=()=>{
        const current=previous.result;
        const rev=(current?.rev||0)+1;
        const concurrent=current && current.rev!==alignedRevision;
        // The UI keeps its current snapshot. After merging, future writes from
        // this tab still need to preserve changes visible only to the other tab.
        nextAlignedRevision=concurrent && !reset ? null : rev;
        let result={...local,rev};
        if(reset)store.clear();
        if(concurrent && !reset){
          const {bookOrder,notes,personalNotes,pendingCapsuleDeletes,...rest}=local;
          const {bookOrder:oldOrder,notes:oldNotes,personalNotes:oldPersonalNotes,pendingCapsuleDeletes:oldDeletes,...oldRest}=baseline;
          const {books:legacyBooks,...latest}=current;
          const order=latest.bookOrder || legacyBooks?.map(book=>book.id) || [];
          const added=bookOrder.filter(id=>!saved.has(id) && !order.includes(id));
          result={...mergeEdits(oldRest,rest,latest),rev,
            bookOrder:[...added,...order.filter(id=>!saved.has(id)||next.has(id))],
            notes:mergeNotes(oldNotes,notes,latest.notes||[]),
            personalNotes:mergePersonalNotes(oldPersonalNotes,personalNotes,latest.personalNotes||[]),
            pendingCapsuleDeletes:mergePendingDeletes(oldDeletes,pendingCapsuleDeletes,latest.pendingCapsuleDeletes||[])};
        }
        const retained=new Set(result.bookOrder);
        const existing=new Set(current?.bookOrder);
        for(const [id,book] of next){
          if(!retained.has(id))continue;
          if(concurrent && !reset && !saved.has(id) && existing.has(id))continue;
          if(reset || !current?.bookOrder || !saved.has(id)){
            store.put(book);
          }else if(saved.get(id)!==book){
            if(!concurrent)store.put(book);
            else{
              const read=store.get(id);
              read.onsuccess=()=>{if(read.result)store.put(mergeEdits(saved.get(id),book,read.result));};
            }
          }
        }
        for(const id of saved.keys())if(!next.has(id))store.delete(id);
        shelf.put(result,'state');
      };
      tx.oncomplete=()=>{
        baseline=local;
        alignedRevision=nextAlignedRevision;
        saved=next;
        resolve();
      };
      tx.onabort=()=>reject(tx.error||Error('Could not save the library.'));
    });
  }
  return {initial,write};
}
