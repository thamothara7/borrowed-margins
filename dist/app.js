import {openLibrary} from '../src/library-store.js';
import {CloudPanel} from '../src/cloud-panel.jsx';
import {cloudSupported, finishDropbox} from '../src/cloud.js';
import {SarvamPanel} from '../src/sarvam-panel.jsx';
import {ShareBook, SharedBook, mountShare} from '../src/share.jsx';
import {paths} from '../src/icons.js';
import {createReaderView} from '../src/reader.jsx';
import {bookFileTypes, paginateBook, readBookFile} from '../src/import-book.js';
import {bookIntro, bookPacket, countWords, maxBookPacket, readBookPacket} from './exchange.js';
import {themes} from './stories.js';
import {id,seed,packet,readPacket,receive,readScene,validTheme,verifiedEvidence,allowedAudio,maxAudio,due} from './core.js';
const $=s=>document.querySelector(s), mount=$('#app'), dlg=$('#dialog');
const authorServer=Boolean($('meta[name=author-server]'));
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico=(name,w=19)=>`<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name==='more'?3.4:1.75}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const btn=(act,html,cls='outline',v='',label='')=>`<button type="button" class="${cls}" data-a="${act}" data-v="${safe(v)}" ${label?`aria-label="${safe(label)}" title="${safe(label)}"`:''}>${html}</button>`;
const tool=(a,ic,label,v='')=>btn(a,ico(ic,21),'icon',v,label);
let storage,state,screen='shelf',book,page=0,filter='waiting',ai=false,timer,recorder=null,busy=false,recSession=0,draft=null,voice=null,quiz=0,answers=[],inMemory=false;
const allBooks=()=>state.books;
const notes=(box)=>state.notes.filter(n=>n.box===box);
function tell(msg){clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4600)}
async function init(){
  try{
    storage=await openLibrary();
    state=storage.initial||seed();
  }catch{inMemory=true;state=seed()}
  state.notes=state.notes.filter(note=>!note.sample);
  const localServer=Boolean($('meta[name=local-server]'));
  if(localServer){
    try{
      const res=await fetch('/api/status',{signal:AbortSignal.timeout(2000)});
      if(res.ok && res.headers.get('content-type')?.includes('application/json')){
        const status=await res.json();
        ai=status.available===true;
        shareOrigin=status.shareOrigin||null;
      }
    }catch{}
  }
  render();
  if(localServer){
    openIncomingLink();
    window.addEventListener('hashchange',openIncomingLink);
  }
  finishDropbox().then(connected=>{if(connected)openCloud();}).catch(error=>tell(error.message));
}
let unmountShare=null, shareOrigin=null;
let commits=Promise.resolve();
function save(){
  if(inMemory)return;
  const revision=state.rev;state.rev++;
  const value={...structuredClone({...state,books:undefined}),books:state.books.slice()};
  commits=commits.then(async()=>{
    if(inMemory)return;
    try {await storage.write(value,revision);}
    catch {
      inMemory=true;
      tell('Could not save. Check storage or another tab. Back up new books before leaving.');
      render();
    }
  });
  return commits;
}
const renderView = createReaderView(mount);
function render(){
  const reading=screen==='reader';
  document.documentElement.classList.toggle('dark',reading&&state.prefs.night);
  document.title=(reading?book.title:screen==='shelf'?'Bookshelf':'Capsules')+' · Borrowed Margins';
  renderView({state, screen, book, page, filter, inMemory, books:allBooks(), authorServer, cloudEnabled:cloudSupported(), onSelection:anchor=>compose(anchor)});
}
function stopMedia(){
  recSession++;
  if(recorder){recorder.onstop=null;clearInterval(recorder.tick);clearTimeout(recorder.timer);if(recorder.state!=='inactive')recorder.stop();recorder.stream.getTracks().forEach(t=>t.stop());recorder=null}
}
function clearShare(){unmountShare?.();unmountShare=null}
function close(){clearShare();stopMedia();voice=null;draft=null;dlg.querySelectorAll('audio').forEach(a=>a.pause());dlg.close();dlg.innerHTML='';busy=false}
function modal(title,html,canClose=true){
  clearShare();stopMedia();dlg.querySelectorAll('audio').forEach(a=>a.pause());
  dlg.innerHTML=`<div class="top"><h2 id="dialog-title">${title}</h2>${canClose?tool('close','close','Close'):''}</div>${html}`;
  if(!dlg.open)dlg.showModal();
  dlg.scrollTop=0;
  const first=dlg.querySelector('input:not([hidden]), textarea, button:not([data-a=close]), summary, select');
  if(first)first.focus({preventScroll:true});
}
function go(next){close();screen=next;render();window.scrollTo(0,0);const h=document.querySelector('main h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}}
function startRead(b,p){book=b;page=p??(state.reading[book.id]?.page||0);go('reader')}
let savingPage=false;
async function move(delta){
  if(savingPage)return;
  savingPage=true;
  const previousBook=book, nextPage=page+delta;
  const progress=state.reading[book.id]||={};
  try{
    if(nextPage>=book.scenes.length){
      progress.finished ||= Date.now();
      progress.page=0;
      await save();
      if(screen!=='reader'||book!==previousBook)return;
      go('shelf');
      modal('Story complete',`<p>You finished <b>${safe(book.title)}</b>. Try recalling it now, or come back tomorrow for a memory check.</p><div class="end">${btn('close','Bookshelf')+btn('review','Try recall','primary',book.id)}</div>`);
      return;
    }
    progress.page=nextPage;
    await save();
    if(screen==='reader'&&book===previousBook){
      page=nextPage;
      go('reader');
    }
  }finally{savingPage=false;}
}
function reveal(tags){
  const hits=state.notes.filter(n=>readScene(n,book,page,tags));
  if(!hits.length)return move(1);
  hits.forEach(n=>Object.assign(n,{box:'open',foundIn:book.id,foundOn:page,where:book.title+' · Scene '+(page+1)}));
  save();render();
  modal('You found a note',`<p>This scene opened ${hits.length===1?'a capsule':hits.length+' capsules'}. You can also find ${hits.length===1?'it':'them'} in Discovered.</p>${hits.map(n=>btn('view',ico(n.audio?'sound':'inbox')+'Open '+safe(n.from)+'’s '+(n.sample?'sample ':n.audio?'voice ':'text ')+'note','primary full',state.notes.indexOf(n))).join('')}${btn('advance','Keep reading','textbtn full')}`);
}
function chooseScene(info=''){
  modal('What happened here?',`<p>${safe(info)} Choose the closest moment to check for notes. Skip if nothing fits.</p><select id="moment">${themeOptions()}</select><div class="end">${btn('skipscene','Skip')+btn('manual','Check notes','primary')}</div>${ai?`<hr><p class="muted">Send just this finished scene to Sarvam to suggest a moment. Your notes stay here.</p>${btn('classify','Suggest with Sarvam','outline full')}`:''}`)
}
function themeOptions(chosen){return '<option value="">Choose a moment</option>'+Object.entries(themes).map(([k,v])=>`<option value="${k}" ${chosen===k?'selected':''}>${v}</option>`).join('')}
function help(){
  modal('How it works',`<ol><li><b>Leave a note.</b> Record up to 20 seconds or write a memory. Choose a moment, like an unexpected kindness, or select a sentence or use the bookmark beside a paragraph.</li><li><b>Give it to a friend.</b> Use Share book to download a book file with any selected notes. Send it privately and have your friend choose Import book. You can also exchange individual capsules. For a quick test choose “Try it here”.</li><li><b>Read at your own pace.</b> Finish a matching scene to open the note, then describe what you remember. You can send a reply back as a file.</li></ol><p class="muted">${ai?'Optional Sarvam suggestions are available.':'Choose a matching moment as you read.'}</p>${btn('close','Got it','primary full')}`)
}
function hint(n){
  if(!n)return;
  const choices=allBooks().filter(b=>n.anchor?n.anchor.book===b.id:b.tags?.flat().includes(n.theme));
  modal('A note from '+safe(n.from),`<p>${n.anchor?'This capsule is pinned to a particular passage.':n.sample?'Look for a small act of kindness. This sample is a fictional written note.':choices.length?'Read one of these stories to find a moment your friend chose.':'Choose a book and look for a moment your friend might have picked.'}</p>${choices.map(b=>btn('hintread',ico('book')+safe(b.title),'outline full',b.id+'|'+state.notes.indexOf(n))).join('')}<p class="muted">If you have passed the moment, choosing the story here restarts it. Finish the matching scene to open your note.</p>`)
}
function compose(anchor=null,replyTo=null){
  draft={anchor,replyTo};voice=null;
  modal(replyTo?'Reply from memory':'Leave a note',`
  <p>${replyTo?'With the page hidden, describe the scene and why it made you think of your friend.':'Record a memory for a friend to discover as they read.'}</p>
  <label for="sender">Your name</label><input id="sender" value="${safe(state.name)}" maxlength="40" placeholder="First name or nickname" autocomplete="off">
  <div class="row record"><div id="rec">${btn('record',ico('mic')+'Record voice','primary')}</div>
    <input hidden type="file" id="audiofile" accept="audio/*"><button class="textbtn" id="upload" data-a="upload">${ico('upload',17)} Audio file</button></div>
  <div id="clip"></div><small id="micinfo" aria-live="polite">Up to 20 seconds. You can also leave just text.</small>
  <label for="body">Message or transcript</label><textarea id="body" rows="3" maxlength="650" placeholder="Remember that day when…"></textarea>
  ${anchor?`<label>Pinned passage</label><blockquote>${safe(anchor.line)}</blockquote>`:replyTo?'':`<label for="moment">When should it open?</label><select id="moment">${themeOptions()}</select><small>Works across stories. To pin one paragraph, tap its bookmark while reading.</small>`}
  ${ai?`<details><summary>Optional Sarvam tools</summary><small>Transcription sends your recording to Sarvam. Suggestion sends only the text box. Check the result before saving.</small><div class="row">${btn('transcribe','Transcribe','outline')+(!anchor&&!replyTo?btn('suggest','Suggest moment','outline'):'')}</div></details>`:''}
  <p class="error" id="warning" role="alert"></p>
  <div class="end">${btn('close','Cancel')+btn('seal',replyTo?'Save reply':'Seal capsule','primary')}</div>`);
}
function warn(s){let w=$('#warning');if(!w&&dlg.open){w=document.createElement('p');w.className='error';w.id='warning';w.setAttribute('role','alert');dlg.append(w)}if(w){w.textContent=s;w.scrollIntoView({block:'nearest'})}else tell(s)}
const audioHtml=n=>n.audio?`<audio controls preload="metadata" src="${n.audio}"></audio>`:'';
function resetClip(){
  stopMedia();voice=null;$('#clip').innerHTML='';$('#rec').innerHTML=btn('record',ico('mic')+'Record voice','primary');
  $('#micinfo').textContent='Up to 20 seconds. You can also leave just text.';$('#upload').hidden=false;$('#audiofile').value='';
}
async function useClip(file,auto=false,ticket=recSession){
  if(!file||ticket!==recSession)return;
  const type=file.type.split(';')[0].toLowerCase();
  if(!allowedAudio.includes(type)||!file.size||file.size>maxAudio)throw Error('Use a WebM, MP4, MP3, WAV, AAC or OGG file under 1.5 MB.');
  const blob=new Blob([file],{type}),url=URL.createObjectURL(blob);
  try{
    const sample=new Audio();
    await new Promise((ok,no)=>{
      const t=setTimeout(()=>no(Error('Cannot read this clip. Try MP3 or record again.')),4500);
      sample.onloadedmetadata=()=>{clearTimeout(t);ok()};
      sample.onerror=()=>{clearTimeout(t);no(Error('This browser cannot play the file. Try MP3.'))};sample.src=url;
    });
    if(!auto&&(!Number.isFinite(sample.duration)||sample.duration>20.2))throw Error('Choose an audio file up to 20 seconds long with a known duration.');
    const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob)});
    if(ticket!==recSession)return;
    voice={data,blob};$('#clip').innerHTML=audioHtml({audio:data});$('#upload').hidden=true;
    $('#rec').innerHTML=btn('discard',ico('trash',17)+'Remove audio','outline');
    $('#micinfo').textContent='Listen before sealing. A transcript helps friends using another browser.';
    $('#warning').textContent='';
  }finally{URL.revokeObjectURL(url)}
}
async function record(){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Microphone unavailable. Use HTTPS or localhost, import audio, or write a note.');
  const ticket=++recSession;
  $('#rec').innerHTML='<small>Waiting for microphone…</small>';$('#upload').hidden=true;
  $('#warning').textContent='';
  let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(ticket!==recSession){stream.getTracks().forEach(t=>t.stop());return}
    const mimeType=['audio/mp4','audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    const r=new MediaRecorder(stream,mimeType?{mimeType,audioBitsPerSecond:64000}:{}),chunks=[];
    recorder=r;
    r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    r.onstop=async()=>{
      clearInterval(r.tick);clearTimeout(r.timer);stream.getTracks().forEach(t=>t.stop());
      if(ticket!==recSession)return;
      recorder=null;$('#rec').innerHTML='<small>Preparing audio…</small>';
      try{await useClip(new Blob(chunks,{type:r.mimeType||chunks[0]?.type}),true,ticket)}
      catch(e){if(ticket===recSession){resetClip();warn(e.message)}}
    };
    r.onerror=()=>{if(ticket===recSession){resetClip();warn('Recording failed. Try an audio file.')}};
    r.start();r.timer=setTimeout(()=>{if(r.state==='recording')r.stop()},20000);
    $('#rec').innerHTML=btn('stop',ico('stop')+'Stop recording','danger');
    $('#micinfo').innerHTML='<span id="timer">0 / 20 s</span> · Recording stops automatically.';
    const begin=Date.now();r.tick=setInterval(()=>{const label=$('#timer');if(label)label.textContent=Math.min(20,Math.floor((Date.now()-begin)/1000))+' / 20 s'},500);
  } catch{
    stream?.getTracks().forEach(t=>t.stop());
    if(ticket===recSession){resetClip();warn('No microphone access. Allow it in your browser, choose an audio file, or type your note.')}
  }
}
async function post(path,body){
  const isAudio=body instanceof Blob;
  const response=await fetch('/api/'+path,{method:'POST',body:isAudio?body:JSON.stringify(body),
    headers:{'Content-Type':isAudio?body.type:'application/json','X-BM-Request':'1'},signal:AbortSignal.timeout(21000)});
  const data=await response.json();if(!response.ok)throw Error(data.error||'Service unavailable. Choose manually.');
  return data;
}
async function aiStep(act,el){
  const ticket=recSession;
  const original=el.innerHTML;el.disabled=true;el.textContent='Checking…';busy=true;
  try{
    if(act==='transcribe'){
      if(!voice)throw Error('Record a message or add audio first.');
      const old=$('#body').value;
      const r=await post('transcribe',voice.blob);
      if(ticket===recSession){
        if(r.transcript.length>650||old!==$('#body').value)throw Error('The transcript is too long or your note changed. Keep the current text or try again.');
        if(!old||confirm('Replace the current text with the transcript?'))$('#body').value=r.transcript;
        $('#warning').textContent='';
      }
      return;
    }
    const scene=act==='classify';
    const text=scene?book.scenes[page].join('\n\n'):$('#body').value.trim();
    if(!text)throw Error('Add a transcript or type the note first.');
    const {match}=await post('theme',{text,kind:scene?'scene':'note'});
    if(ticket!==recSession)return;
    if(!scene&&$('#body').value.trim()!==text)throw Error('The note changed. Ask again.');
    if(!verifiedEvidence(match,text))throw Error('No clear match. Choose manually or skip.');
    $('#moment').value=match.theme;
    const feedback=document.createElement('p');feedback.className='suggestion';
    feedback.textContent='Suggested from “'+match.quote+'”. Check the selected moment.';
    $('.suggestion')?.remove();$('#moment').after(feedback);
    if($('#warning'))$('#warning').textContent='';
  }catch(e){if(ticket===recSession)warn(e.message||'Try manual mode.')}
  finally{if(ticket===recSession)busy=false;el.disabled=false;el.innerHTML=original}
}
function seal(){
  if(busy||recorder||(!voice&&!$('#rec button')))throw Error('Finish the current recording or request first.');
  const from=$('#sender').value.trim(),body=$('#body').value.trim(),theme=$('#moment')?.value;
  if(!from)throw Error('Add your name or a nickname.');
  if(!body&&!voice)throw Error('Record something or write a message.');
  if(!draft.replyTo&&!draft.anchor&&!validTheme(theme))throw Error('Choose a moment for your note.');
  const n={id:id(),box:'outgoing',from,body,audio:voice?.data,theme,...draft};
  packet(n,state.books);state.name=from;state.notes.push(n);save();voice=null;
  const k=state.notes.length-1;draft=null;render();
  modal(n.replyTo?'Reply saved':'Capsule sealed',`<p>Saved under Created. No message has been sent. Export the file and send it privately to someone with the reader.</p>
    <p class="muted">Anyone with the file can access its contents. Only share with someone you trust.</p>
    ${btn('export',ico('download')+'Export '+(n.replyTo?'reply':'capsule'),'primary full',k)}
    ${n.anchor?btn('share',ico('upload')+'Share with book','outline full',n.anchor.book):''}
    ${n.replyTo?'':btn('try','Try it here','outline full',k)}${btn('close','Done','textbtn full')}`)
}
function openNote(k){
  const n=state.notes[k];if(!n||n.box==='waiting')return;
  const sent=n.box==='outgoing';
  const original=n.replyTo&&state.notes.find(m=>m.id===n.replyTo&&m.box==='outgoing');
  modal((n.replyTo?'Reply':'Note')+' from '+safe(n.from),`
    <small>${safe(n.where||(sent?'Created on this device':n.replyTo?'In reply to your note':'Discovered'))}${n.sample?' · Fictional sample':''}</small>
    ${n.anchor?`<details><summary>Pinned passage</summary><blockquote>${safe(n.anchor.line)}</blockquote></details>`:''}
    ${audioHtml(n)}${n.body?`<blockquote>${safe(n.body)}</blockquote>`:''}
    ${original?`<details><summary>Your original note</summary>${audioHtml(original)}<p>${safe(original.body)}</p></details>`:''}
    ${sent?`<p>${safe(n.anchor?'Pinned to “'+n.anchor.line+'”':themes[n.theme]||'Reply to a friend')}</p><small>Exported files contain the message in clear text and the recording when present.</small>${btn('export',ico('download')+'Export file','primary full',k)}
      ${n.anchor&&allBooks().some(b=>b.id===n.anchor.book)?btn('share','Share with book','outline full',n.anchor.book):''}
      ${n.replyTo||state.notes.some(m=>m.id===n.id&&m.box!=='outgoing')?'':btn('try','Try it here','outline full',k)}`:
    n.replyTo?'':`<p>What happened in this scene? How does it connect to this note?</p>
    ${n.sample?btn('practice','Recall the scene','primary full',k):btn('reply',ico('undo')+'Record a reply','primary full',k)}
    ${screen==='reader'&&n.foundOn===page&&n.foundIn===book.id?btn('advance','Continue','textbtn full'):''}`}`)
}
function download(data, filename){
  const anchor=document.createElement('a');
  const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
  anchor.href=url;
  anchor.download=filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function exportNote(k){
  const note=state.notes[k];
  download(packet(note,state.books),'capsule-'+note.id.slice(0,8)+'.margin');
}
function importNote(note){
  state.notes=receive(state.notes,note);save();filter=note.box;go('notes');
  if(note.replyTo)openNote(state.notes.length-1);
  else hint(note);
}
function newBook(){
  modal('Import book',`<p>Choose a PDF, EPUB, DOCX, TXT, Markdown or shared book file.</p>
    <label for="book-file">Book file</label><input type="file" id="book-file" accept="${bookFileTypes}">
    <details><summary>Paste text instead</summary>
      <label for="title">Title</label><input id="title" maxlength="120" placeholder="Book title">
      <label for="paste">Book text</label><textarea id="paste" rows="7" maxlength="60000" placeholder="Use blank lines between paragraphs"></textarea>
      ${btn('savebook','Add pasted book','outline full')}
    </details>
    <p id="warning" role="alert" class="error"></p>${btn('importbook','Import file','primary full')}`);
}
function addBook(title,text,author,thumbnail,sourceFormat){
  const scenes=paginateBook(text);
  if(!scenes.length)throw Error('Enter some readable book text.');
  state.books.unshift({id:id(),title,author,scenes,thumbnail,sourceFormat,words:countWords(scenes),intro:bookIntro(scenes),genre:'Imported book'});
  save();go('shelf');tell('Book added to your bookshelf.');
}
async function importBook(element){
  const file=$('#book-file').files[0];
  if(!file)throw Error('Choose a book file first.');
  const ticket=recSession;
  element.disabled=true;
  try {
    if(/\.marginbook$/i.test(file.name)){
      if(file.size>maxBookPacket)throw Error('This shared book file exceeds 30 MB.');
      const shared=readBookPacket(await file.text());
      if(ticket===recSession)receiveBook(shared);
    } else {
      const {title,text,author,thumbnail}=await readBookFile(file);
      const ext=file.name.split('.').at(-1).toUpperCase();
      if(ticket===recSession)addBook(title,text,author,thumbnail,ext==='MD'?'MARKDOWN':ext);
    }
  } catch(error){
    if(ticket===recSession)warn(error.message);
  } finally {
    element.disabled=false;
  }
}
function receiveBook({book:incoming,notes:incomingNotes}){
  const existing=allBooks().find(item=>item.id===incoming.id);
  if(existing && JSON.stringify(existing.scenes)!==JSON.stringify(incoming.scenes)){
    throw Error('A different version of this book is already on your shelf.');
  }
  const importedIds=new Set(state.notes.filter(note=>note.box!=='outgoing').map(note=>note.id));
  const newNotes=incomingNotes.filter(note=>!importedIds.has(note.id));
  if(!existing)state.books.unshift(incoming);
  state.notes.push(...newNotes);
  if(!existing||newNotes.length)save();
  go('shelf');
  tell(newNotes.length ? `Book ready. ${newNotes.length} ${newNotes.length===1?'note':'notes'} to discover while reading.` :
    existing ? 'This book is already on your shelf.' : 'Book added to your bookshelf.');
  if(newNotes.length && existing){
    const first=newNotes.reduce((earlier,note)=>earlier.anchor.page<=note.anchor.page?earlier:note);
    hint(first);
  }
}
function shareView(title,component,props){
  modal(title,'<div id="share-view"></div>');
  unmountShare=mountShare($('#share-view'),component,props);
}
function openCloud(initialBook){
  if(cloudSupported())shareView('Cloud storage',CloudPanel,{books:allBooks(),notes:state.notes,initialBook,onRestore:receiveBook});
}
function openIncomingLink(){
  const match=/^#book=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(location.hash);
  if(match)shareView('Shared book',SharedBook,{token:match[1],onImport:shared=>{
    receiveBook(shared);
    history.replaceState(null,'',location.pathname+location.search);
  }});
}
function shareBook(b){
  shareView('Share book',ShareBook,{
    book:b,notes:state.notes.filter(note=>note.box==='outgoing' && note.anchor?.book===b.id),
    origin:shareOrigin,onDownload:raw=>{
      const filename=b.title.replace(/[\u0000-\u001f<>:"/\\|?*]/g,'-').slice(0,80).trim()||'book';
      download(raw,filename+'.marginbook');
      tell('Book file prepared for sharing.');
    }
  });
}
function practice(k){
  const n=state.notes[k],b=allBooks().find(b=>b.id===n.foundIn);
  if(!b)return warn('This story is no longer on the shelf.');
  modal('Recall the scene',`<p>What did someone do for another person in this scene? Say it aloud or jot it down.</p><textarea rows="3" aria-label="Your memory" placeholder="I remember…"></textarea>
    <details><summary>Check the scene</summary><p>${safe(b.scenes[n.foundOn].join(' '))}</p></details><small>Practice text disappears when you close this window.</small>${btn('close','Done','primary full')}`)
}
function showQuiz(){
  const questions=book.quiz||[['What changed for someone in this story?','Think about what was different in the first and last scenes. Compare your answer with the text.']];
  if(quiz===questions.length){
    const p=state.reading[book.id];p.reviewed=Date.now();p.result=answers.filter(Boolean).length;p.total=questions.length;save();render();
    modal('Recall complete',`<p>You remembered ${p.result} of ${p.total} by your own count. Revisit this story in a day to see what stays with you.</p>${btn('read','Read again','outline full',book.id)+btn('close','Done','primary full')}`);return
  }
  const [q,a]=questions[quiz];
  modal('Recall · '+(quiz+1)+' of '+questions.length,`<p>${safe(q)}</p><small>Say your answer aloud before checking.</small>
    <details><summary>Check your memory</summary><blockquote>${safe(a)}</blockquote>${!book.quiz?`<details><summary>Compare scenes</summary><p>${safe(book.scenes[0].join(' '))}</p>${book.scenes.length>1?`<p>${safe(book.scenes.at(-1).join(' '))}</p>`:''}</details>`:''}
    <div class="row">${btn('grade','Missed it','outline','no')+btn('grade','Remembered','primary','yes')}</div></details>`)
}
function options(b){
  const p=state.reading[b.id]||{};
  modal(safe(b.title),`<p>${safe(b.intro)}</p><small>${b.scenes.length} scenes · ${p.finished?'Completed':'Scene '+((p.page||0)+1)}${p.total?' · Last recall '+p.result+'/'+p.total:''}</small>
    ${btn('read',p.finished?'Read again':'Read story','primary full',b.id)}
    ${p.finished?btn('review','Recall story','outline full',b.id):p.page?btn('restart','Start over','outline full',b.id):''}
    ${cloudSupported()?btn('cloud','Back up book','outline full',b.id):''}
    ${btn('dropbook','Remove book','danger full',b.id)}`)
}
function prefs(){
  modal('Reading settings',`<label for="size">Text size</label><select id="size">${['Small','Regular','Large','Extra large'].map((s,i)=>`<option value="${i}" ${i===state.prefs.size?'selected':''}>${s}</option>`).join('')}</select>
  ${btn('night',ico(state.prefs.night?'sun':'moon')+(state.prefs.night?'Light page':'Dark page'),'outline full')+btn('close','Done','primary full')}`)
}
function privacy(){
  modal('Storage & privacy',`<p>Books, progress and notes live in this browser. Cloud backups send a readable copy and any notes you select to your connected storage provider. Clearing site data can erase local copies. Creating a share link uploads the book and selected notes for up to 24 hours. Anyone with the link can import a copy.</p>
  <p>Sealing controls when a message appears. Anyone with the file or device can inspect it. Deleting here cannot recall another copy.</p>
  <p>${ai?'Sarvam is configured. Only explicit AI actions send audio, your message text or a finished pasted scene for processing.':'Local mode. The included stories use editorial tags. Sarvam tools appear only with a configured local server.'}</p>
  ${btn('reset','Erase local data','danger full')+btn('close','Close','textbtn full')}`)
}
async function action(a,v,el){
  const b=allBooks().find(x=>x.id===v);
  const n=state.notes[Number(v)];
  switch(a){
    case 'close':close();break;
    case 'shelf':go('shelf');break;
    case 'notes':filter=notes('waiting').length?'waiting':notes('open').length?'open':'outgoing';go('notes');break;
    case 'tab':filter=v;render();break;
    case 'read':startRead(b);break;
    case 'hintread':{
      const [bid,k]=v.split('|'), story=allBooks().find(x=>x.id===bid);
      const note=state.notes[Number(k)];
      if(!story||!note)break;
      const target=note.anchor?.page ?? story.tags.findIndex((tags,i)=>readScene(note,story,i,tags));
      const progress=state.reading[bid]?.page||0;
      startRead(story,progress>target?0:progress);break
    }
    case 'options':options(b);break;
    case 'restart':state.reading[b.id]={page:0};save();startRead(b,0);break;
    case 'prev':await move(-1);break;
    case 'next':if(savingPage)break;if(book.tags)reveal(book.tags[page]);else if(notes('waiting').some(m=>m.theme&&!m.sample))chooseScene();else reveal([]);break;
    case 'advance':await move(1);break;
    case 'skipscene':reveal([]);break;
    case 'manual':if(validTheme($('#moment').value))reveal([$('#moment').value]);else warn('Choose a moment or skip.');break;
    case 'view':openNote(Number(v));break;
    case 'pin':{
      const paragraph=Number(v), line=book.scenes[page][paragraph];
      compose({book:book.id,page,paragraph,line,start:0,end:line.length});break
    }
    case 'reply':compose(null,n.id);break;
    case 'compose':compose();break;
    case 'hint':hint(v===''?(notes('waiting').findLast(note=>!note.sample)||notes('waiting')[0]):n);break;
    case 'help':help();break;
    case 'privacy':privacy();break;
    case 'type':prefs();break;
    case 'sarvam':if(authorServer)shareView('Sarvam AI',SarvamPanel,{configured:ai});break;
    case 'night':state.prefs.night=!state.prefs.night;save();render();prefs();break;
    case 'record':await record();break;
    case 'stop':if(recorder?.state==='recording')recorder.stop();break;
    case 'upload':$('#audiofile').click();break;
    case 'discard':resetClip();break;
    case 'seal':seal();break;
    case 'classify':case 'suggest':case 'transcribe':if(!busy)await aiStep(a,el);break;
    case 'try':importNote(readPacket(packet(n,state.books),state.books));break;
    case 'import':$('#incoming').click();break;
    case 'export':exportNote(Number(v));break;
    case 'add':newBook();break;
    case 'savebook':{
      const title=$('#title').value.trim(),text=$('#paste').value.trim();
      if(!title||!text)throw Error('Enter both a title and book text.');
      addBook(title,text);break
    }
    case 'importbook':await importBook(el);break;
    case 'share':shareBook(b);break;
    case 'cloud':openCloud(b?.id);break;
    case 'review':book=b;quiz=0;answers=[];showQuiz();break;
    case 'practice':practice(Number(v));break;
    case 'grade':answers.push(v==='yes');quiz++;showQuiz();break;
    case 'dropbook':if(confirm('Remove this story and its progress? Discovered notes will remain.')){state.books=state.books.filter(x=>x.id!==v);delete state.reading[v];save();go('shelf')}break;
    case 'remove':if(confirm('Delete this copy of the capsule?')){state.notes.splice(Number(v),1);save();render()}break;
    case 'reset':if(confirm('Permanently erase all your notes, stories and progress from this browser?')){state={...seed(),rev:state.rev};save();book=null;draft=null;voice=null;go('shelf')}break;
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && recorder?.state==='recording')recorder.stop();
});
document.addEventListener('click',e=>{
  const target=e.target.closest('[data-a]');
  if(target)action(target.dataset.a,target.dataset.v??'',target).catch(err=>warn(err.message));
});
document.addEventListener('change',async e=>{
  const el=e.target;
  try{
    if(el.id==='size'){state.prefs.size=Number(el.value);save();render()}
    if(el.id==='audiofile'&&el.files[0]){
      const ticket=recSession;
      busy=true;$('#rec button').disabled=true;$('#upload').disabled=true;
      try{await useClip(el.files[0])}finally{if(ticket===recSession){busy=false;$('#rec button').disabled=false;$('#upload').disabled=false}}
    }
    if(el.id==='incoming'&&el.files[0]){
      const f=el.files[0];if(f.size>2200000)throw Error('This capsule is too large.');
      importNote(readPacket(await f.text(),state.books));
    }
  }catch(err){warn(err.message)}
  finally{if(el.id==='audiofile'||el.id==='incoming')el.value=''}
});
dlg.addEventListener('cancel',e=>{e.preventDefault();close()});
window.addEventListener('pagehide',()=>{if(dlg.open)close();else stopMedia()});
init();
