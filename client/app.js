import {openLibrary} from './lib/library-store.js';
import {deleteBookTranslationCache} from './lib/translation-cache.js';
import {CloudPanel} from './components/CloudPanel.jsx';
import {
  activeUser, canSyncReaderState, cloudSupported, deleteCloudCapsule, disconnect, dismissShareNotification, finishDropbox,
  libraryEnabled, listShareNotifications, loadCloudReaderStateWithMeta, onAuthChange, parseShareHash,
  runReaderStateSync, saveCloudCapsule, saveCloudReaderState, setRuntimeCloudDefaults, syncCapsules
} from './lib/cloud.js';
import {extractReaderSyncPayload, mergeReaderState, withNextSyncVersion} from '../shared/reader-sync.js';
import {ProfileModal} from './components/ProfileModal.jsx';
import {CommandPalette} from './components/ui/CommandPalette.jsx';
import {SarvamPanel} from './components/SarvamPanel.jsx';
import {ShareBook, SharedBook, mountShare} from './components/ShareModal.jsx';
import {Walkthrough} from './components/Walkthrough.jsx';
import {DiscoverBooks} from './components/DiscoverBooks.jsx';
import {discoverBooks} from './lib/discover-books.js';
import {formatGutenbergBook, needsGutenbergCleanup} from '../shared/gutenberg.js';
import {sampleBook, sampleBookNote} from './lib/sample-book.js';
import {ImportModal} from './components/ImportModal.jsx';
import {paths} from './lib/icons.js';
import {createReaderView, ReadingPrefs} from './components/Reader.jsx';
import {bookFileTypes, paginateBook, readBookFile} from './lib/import-book.js';
import {bookIntro, bookPacket, countWords, maxBookPacket, readBookPacket} from '../shared/exchange.js';
import {originals, themes} from '../shared/stories.js';
import {SARVAM_LANGUAGES} from '../shared/languages.js';
import {id,seed,packet,readPacket,receive,readScene,validTheme,verifiedEvidence,allowedAudio,maxAudio,due,normalizeActivity,recordReadingActivity,enrichAnchor,resolvePassage} from '../shared/core.js';

const $=s=>document.querySelector(s), mount=$('#app'), dlg=$('#dialog');
const authorServer=Boolean($('meta[name=author-server]'));
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico=(name,w=19)=>`<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name==='more'?3.4:1.75}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const btn=(act,html,cls='outline',v='',label='')=>`<button type="button" class="${cls}" data-a="${act}" data-v="${safe(v)}" ${label?`aria-label="${safe(label)}" title="${safe(label)}"`:''}>${html}</button>`;
const tool=(a,ic,label,v='')=>btn(a,ico(ic,21),'icon',v,label);

let storage,state,screen='shelf',book,page=0,filter='waiting',ai=false,timer,recorder=null,busy=false,recSession=0,draft=null,voice=null,quiz=0,answers=[],inMemory=false;
let unmountShare=null, shareOrigin=null;
let commits=Promise.resolve();
let saveStatus='saved', lastSavedAt=null;
const DRAFT_KEY='bm-note-draft';
function loadDraft(){try{const raw=localStorage.getItem(DRAFT_KEY);return raw?JSON.parse(raw):null;}catch{return null;}}
function saveDraft(value){try{if(value&&(value.body||value.sender))localStorage.setItem(DRAFT_KEY,JSON.stringify(value));else localStorage.removeItem(DRAFT_KEY);}catch{}}
function clearDraft(){try{localStorage.removeItem(DRAFT_KEY);}catch{}}

const allBooks=()=>state.books;
const notes=(box)=>state.notes.filter(n=>n.box===box);
function tell(msg){clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4600)}

function isPlaceholderName(name){
  return !name || ['Google reader', 'Dropbox reader', 'google-user', 'dropbox-user'].includes(name.trim());
}

function isSampleNote(note){
  return Boolean(note?.sample || note?.id===sampleBookNote.id);
}

function hydrateState(loaded){
  const base=seed();
  const next={
    ...base,
    ...loaded,
    prefs:{...base.prefs,...(loaded?.prefs||{})},
    bio:typeof loaded?.bio==='string'?loaded.bio.slice(0,120):'',
    activity:normalizeActivity(loaded?.activity)
  };
  if(loaded?.prefs?.night===undefined){
    try{
      const savedTheme=localStorage.getItem('bm-theme');
      if(savedTheme==='dark'||savedTheme==='light')next.prefs.night=savedTheme==='dark';
      else if(window.matchMedia?.('(prefers-color-scheme: dark)').matches)next.prefs.night=true;
    }catch{}
  }
  if(isPlaceholderName(next.name))next.name='';
  delete next.usage;
  next.notes=(next.notes||[]).filter(note=>!isSampleNote(note));
  next.personalNotes=(Array.isArray(next.personalNotes)?next.personalNotes:[])
    .filter(item=>item && typeof item.id==='string' && item.id && typeof item.bookId==='string' && typeof item.body==='string')
    .map(item=>({
      id:item.id,
      bookId:item.bookId,
      page:Number.isInteger(item.page)?item.page:0,
      paragraph:Number.isInteger(item.paragraph)?item.paragraph:0,
      line:typeof item.line==='string'?item.line:'',
      body:item.body.slice(0,2000),
      createdAt:Number(item.createdAt)||Date.now(),
      updatedAt:Number(item.updatedAt)||Date.now()
    }));
  const seenDel=new Set();
  next.pendingCapsuleDeletes=(Array.isArray(next.pendingCapsuleDeletes)?next.pendingCapsuleDeletes:[])
    .filter(item=>item && typeof item.id==='string' && item.id)
    .map(item=>({id:item.id,box:item.box==='out'?'out':'in',queuedAt:Number(item.queuedAt)||Date.now()}))
    .filter(item=>{const k=`${item.id}:${item.box}`;if(seenDel.has(k))return false;seenDel.add(k);return true;});
  return next;
}

let syncingReaderState=false;
let statePushTimer=null;
function scheduleCloudReaderStatePush(){
  clearTimeout(statePushTimer);
  const user=activeUser();
  if(!user||!canSyncReaderState(user.provider))return;
  statePushTimer=setTimeout(()=>{
    pullCloudReaderState();
  },1500);
}
async function pullCloudReaderState(){
  const user=activeUser();
  if(!user||!canSyncReaderState(user.provider)||syncingReaderState)return;
  syncingReaderState=true;
  try{
    const result=await runReaderStateSync({
      loadRemote:()=>loadCloudReaderStateWithMeta(user.provider),
      saveRemote:(payload,expectedRev)=>saveCloudReaderState(user.provider,payload,{expectedRev}),
      getLocal:()=>state,
      merge:mergeReaderState,
      nextVersion:(local,baseVersion)=>withNextSyncVersion(extractReaderSyncPayload(local),baseVersion),
      onMerged:async merged=>{
        state={...merged,rev:state.rev};
        await save({skipCloudPush:true});
        render();
      }
    });
    if(Number.isInteger(result?.syncVersion) && result.syncVersion>(state.syncVersion||0)){
      state.syncVersion=result.syncVersion;
      await save({skipCloudPush:true});
    }
  }catch{
    // Silent fallback to local-first state when offline or missing Drive scope.
  }finally{
    syncingReaderState=false;
  }
}

function queueCapsuleDelete(note){
  if(!note?.id)return;
  const box=note.box==='outgoing'?'out':'in';
  const list=Array.isArray(state.pendingCapsuleDeletes)?state.pendingCapsuleDeletes:[];
  if(!list.some(item=>item.id===note.id && item.box===box)){
    state.pendingCapsuleDeletes=[...list,{id:note.id,box,queuedAt:Date.now()}];
  }
}

function unqueueCapsuleDelete(id, box){
  if(!Array.isArray(state.pendingCapsuleDeletes))return;
  state.pendingCapsuleDeletes=state.pendingCapsuleDeletes.filter(item=>!(item.id===id && item.box===box));
}

let shareNotifications=[];
let loadingNotifications=false;
async function pullShareNotifications({quiet=true}={}){
  const user=activeUser();
  if(!user||!libraryEnabled()||loadingNotifications)return;
  loadingNotifications=true;
  try{
    shareNotifications=await listShareNotifications(user.provider);
    render();
  }catch(err){
    if(!quiet)tell(err.message);
  }finally{
    loadingNotifications=false;
  }
}

function relativeTime(iso){
  const ms=Date.now()-Date.parse(iso||'');
  if(!Number.isFinite(ms)||ms<60_000)return 'Just now';
  if(ms<3_600_000)return `${Math.floor(ms/60_000)}m ago`;
  if(ms<86_400_000)return `${Math.floor(ms/3_600_000)}h ago`;
  return `${Math.floor(ms/86_400_000)}d ago`;
}

function openNotifications(){
  const list=shareNotifications;
  const rows=list.map(item=>{
    const from=item.senderName?(item.senderEmail&&item.senderEmail!==item.senderName?`${item.senderName} (${item.senderEmail})`:item.senderName):(item.senderEmail||'A reader');
    const noteLabel=item.noteCount?` · ${item.noteCount} ${item.noteCount===1?'note':'notes'}`:'';
    return `<div class="notif-item">
      <div class="notif-item-body">
        <strong>${safe(item.title||'Shared book')}</strong>
        <small>From ${safe(from)}${safe(noteLabel)} · ${safe(relativeTime(item.createdAt))}</small>
      </div>
      <div class="notif-actions">
        ${btn('opennotif','Open book','primary',item.id)}
        ${btn('dismissnotif',ico('close',16),'icon notif-dismiss',item.id)}
      </div>
    </div>`;
  }).join('');
  modal('Notifications',`<div class="notif-modal">
    ${list.length?`<div class="notif-list">${rows}</div>`:'<p class="muted notif-empty">No shared books right now. When someone shares a book with your account email, it will appear here.</p>'}
    <div class="end">
      ${btn('refreshnotifs','Refresh','outline')}
      ${btn('close','Done','textbtn')}
    </div>
  </div>`);
}

let syncingCapsules=false;
async function pullCloudCapsules({quiet=false}={}){
  const user=activeUser();
  if(!user||!libraryEnabled()||syncingCapsules)return;
  syncingCapsules=true;
  try{
    let added=0, pushed=0, flushedDeletes=0;
    // Step 1: Flush any durably queued offline deletes before pulling so removed notes cannot reappear.
    const pendingDeletes=[...(state.pendingCapsuleDeletes||[])];
    const pendingDeleteKeys=new Set(pendingDeletes.map(item=>`${item.id}:${item.box}`));
    for(const item of pendingDeletes){
      try{
        await deleteCloudCapsule(user.provider,item.id);
        unqueueCapsuleDelete(item.id,item.box);
        pendingDeleteKeys.delete(`${item.id}:${item.box}`);
        flushedDeletes++;
      }catch{
        // Keep in queue for next sync/reconnect; do not resurrect locally.
      }
    }
    if(flushedDeletes)save();

    const {own=[],inbox=[],truncated=false}=await syncCapsules(user.provider);
    const remoteOwnIds=new Set(own.map(item=>item.id));
    const known=new Set(state.notes.map(n=>`${n.id}:${n.box==='outgoing'?'out':'in'}`));
    for(const item of own){
      if(item.id===sampleBookNote.id)continue;
      const key=`${item.id}:out`;
      if(pendingDeleteKeys.has(key))continue;
      if(known.has(key)){
        const local=state.notes.find(n=>n.id===item.id&&n.box==='outgoing');
        if(local && !local.synced){local.synced=true;added++;}
        if(local?.replyTo && item.delivered && !local.delivered){local.delivered=true;added++;}
        continue;
      }
      try{
        const parsed=readPacket(item.packet,state.books);
        state.notes.push({...parsed,box:item.box||'outgoing',synced:true,...(parsed.replyTo&&item.delivered?{delivered:true}:{}),...(item.recipientEmail?{recipientEmail:item.recipientEmail}:{}),...(item.where?{where:item.where}:{})});
        known.add(key);
        added++;
      }catch{}
    }
    let inboxAdded=0;
    for(const item of inbox){
      if(item.id===sampleBookNote.id)continue;
      const key=`${item.id}:in`;
      if(pendingDeleteKeys.has(key))continue;
      if(known.has(key)){
        const local=state.notes.find(n=>n.id===item.id && n.box!=='outgoing');
        if(local && item.senderEmail && local.senderEmail!==item.senderEmail){local.senderEmail=item.senderEmail;added++;}
        continue;
      }
      try{
        const parsed=readPacket(item.packet,state.books);
        state.notes.push({...parsed,box:parsed.replyTo?'open':'waiting',synced:true,senderEmail:item.senderEmail});
        known.add(key);
        inboxAdded++;
        added++;
      }catch{}
    }
    // Push any local-only outgoing capsules up to PostgreSQL so nothing stays stuck locally.
    for(const local of state.notes){
      if(local.box!=='outgoing' || local.id===sampleBookNote.id || remoteOwnIds.has(local.id))continue;
      if(pendingDeleteKeys.has(`${local.id}:out`))continue;
      if(truncated && local.synced)continue;
      try{
        const raw=packet(local,state.books);
        await saveCloudCapsule(user.provider,{
          id:local.id,
          packet:raw,
          recipientEmail:local.recipientEmail||undefined,
          box:'outgoing',
          where:local.where||undefined
        });
        local.synced=true;
        pushed++;
      }catch{}
    }
    if(added||pushed){save();render();}
    if(inboxAdded)tell(`${inboxAdded} new ${inboxAdded===1?'capsule':'capsules'} arrived in your inbox!`);
    else if(pushed)tell(`Synced ${pushed} local ${pushed===1?'capsule':'capsules'} to your account.`);
    else if(!quiet)tell((added||flushedDeletes)?`Synced ${added+flushedDeletes} ${added+flushedDeletes===1?'change':'changes'} with your account.`:'Capsules are up to date.');
  }catch(err){
    if(!quiet)tell(err.message);
  }finally{
    syncingCapsules=false;
  }
}

function syncAccountName(user=activeUser()){
  if(user?.name && !isPlaceholderName(user.name) && isPlaceholderName(state.name)){
    state.name=user.name.slice(0,40);
    save();
  }
}

async function init(){
  try{
    storage=await openLibrary();
    const loadedCount=storage.initial?.notes?.length||0;
    state=hydrateState(storage.initial);
    if(state.notes.length<loadedCount)save({skipCloudPush:true});
  }catch{
    inMemory=true;
    state=hydrateState(null);
  }
  render();
  upgradeStarterBooks();
  window.addEventListener('online',()=>{
    if(activeUser() && libraryEnabled()){pullCloudCapsules({quiet:true});pullShareNotifications();}
    if(activeUser() && canSyncReaderState(activeUser().provider))pullCloudReaderState();
  });
  onAuthChange(()=>{
    if(!activeUser()){
      clearTimeout(statePushTimer);
      shareNotifications=[];
    }
    syncAccountName();
    render();
    if(activeUser()&&libraryEnabled()){pullCloudCapsules({quiet:true});pullShareNotifications();}
    if(activeUser()&&canSyncReaderState(activeUser().provider))pullCloudReaderState();
  });
  try {
    const response=await fetch('/api/cloud-config',{signal:AbortSignal.timeout(6000)});
    if(response.ok){
      const config=await response.json();
      setRuntimeCloudDefaults(config.oauth,config.library===true);
      if(config.ai===true)ai=true;
      if(config.library===true)shareOrigin=location.origin;
    }
  } catch {}
  const localServer=Boolean($('meta[name=local-server]'));
  if(localServer){
    try{
      const res=await fetch('/api/status',{signal:AbortSignal.timeout(2000)});
      if(res.ok && res.headers.get('content-type')?.includes('application/json')){
        const status=await res.json();
        ai=status.available===true;
        shareOrigin=status.shareOrigin||shareOrigin||null;
      }
    }catch{}
  }
  render();
  if(activeUser() && libraryEnabled()){
    syncAccountName();
    pullCloudCapsules({quiet:true});
    pullShareNotifications();
  }
  window.addEventListener('hashchange',openIncomingLink);
  let handledDropbox=null;
  try{
    handledDropbox=await finishDropbox();
    if(handledDropbox?.user)syncAccountName(handledDropbox.user);
  }catch(error){
    tell(error.message);
  }
  const openedLink=openIncomingLink();
  if(activeUser()&&canSyncReaderState(activeUser().provider))pullCloudReaderState();
  if(!openedLink && handledDropbox){
    openCloud();
    return;
  }
}

function save({skipCloudPush=false,reset=false}={}){
  if(inMemory){saveStatus='error';return Promise.resolve();}
  saveStatus='saving';
  if(!skipCloudPush)state.stateUpdatedAt=Date.now();
  state.rev++;
  const value={...structuredClone({...state,books:undefined}),books:state.books.slice()};
  commits=commits.then(async()=>{
    if(inMemory)return;
    try {
      await storage.write(value,{reset});
      saveStatus='saved';
      lastSavedAt=Date.now();
      render();
    } catch {
      saveStatus='error';
      tell('Could not save to this browser. Free up storage and retry, or export your changes before leaving.');
      render();
    }
  });
  if(!skipCloudPush)scheduleCloudReaderStatePush();
  return commits;
}

const renderView = createReaderView(mount);
let renderedPage = '';
function animateEntrance(element, distance = 12) {
  if(!element?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  element.animate([
    {opacity:0,transform:`translateY(${distance}px)`},
    {opacity:1,transform:'translateY(0)'}
  ],{duration:320,easing:'cubic-bezier(.22,1,.36,1)'});
}
function render(){
  const reading=screen==='reader';
  const dark=Boolean(state.prefs.night);
  document.documentElement.classList.toggle('dark',dark);
  document.documentElement.setAttribute('data-theme',dark?'dark':'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#141210':'#F6F3EC');
  try{localStorage.setItem('bm-theme',dark?'dark':'light');}catch{}
  document.title=(reading?book.title:screen==='shelf'?'Bookshelf':'Capsules')+' · Borrowed Margins';
  renderView({
    state, screen, book, page, filter, inMemory, books:allBooks(),
    authorServer, aiEnabled:ai, cloudEnabled:cloudSupported(), librarySync:libraryEnabled(), notificationCount:shareNotifications.length, account:activeUser(),
    saveStatus, lastSavedAt,
    onSelection:anchor=>compose(anchor),
    onAddNote:anchor=>composePersonalNote(anchor),
    onOpenBookNotes:()=>book&&openBookNotes(book),
    onToggleFavorite:(bookId,fav)=>{
      const entry=state.reading[bookId]||={page:0};
      entry.favorite=Boolean(fav);
      entry.favoriteAt=Date.now();
      save();render();
    },
    onJump:targetPage=>{
      if(!book||!Number.isInteger(targetPage))return;
      const clamped=Math.max(0,Math.min(book.scenes.length-1,targetPage));
      page=clamped;
      const progress=state.reading[book.id]||={};
      progress.page=clamped;
      progress.lastReadAt=Date.now();
      save();
      render();
      window.scrollTo({top:0,behavior:'instant'});
      const h=document.querySelector('main h1');
      if(h){h.tabIndex=-1;h.focus({preventScroll:true});}
    }
  });
  const nextPage=reading?`${screen}:${book.id}`:screen;
  if(nextPage!==renderedPage){
    animateEntrance(mount.querySelector('main'),reading?6:14);
    renderedPage=nextPage;
  }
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
  animateEntrance(dlg,10);
  dlg.scrollTop=0;
  const first=dlg.querySelector('input:not([hidden]):not([type=file]), textarea, select, button:not([data-a=close])');
  if(first)first.focus({preventScroll:true});
}
function go(next,opts={}){
  close();
  if(!opts.fromHistory){
    if(next==='reader'&&book&&opts.pushHistory&&history.state?.bmScreen!=='reader'){
      if(!history.state?.bmScreen)history.replaceState({bmScreen:opts.fromScreen||'shelf'},'');
      else if(history.state.bmScreen!==(opts.fromScreen||'shelf'))history.replaceState({bmScreen:opts.fromScreen||'shelf'},'');
      history.pushState({bmScreen:'reader',bmBook:book.id,bmFrom:opts.fromScreen||'shelf'},'');
    }else if(next==='reader'&&book&&history.state?.bmScreen==='reader'){
      history.replaceState({bmScreen:'reader',bmBook:book.id,bmFrom:history.state?.bmFrom||'shelf'},'');
    }else if(history.state?.bmScreen==='reader'||opts.replaceHistory){
      history.replaceState({bmScreen:next},'');
    }
  }
  screen=next;render();
  window.scrollTo({top:0,behavior:'instant'});
  const h=document.querySelector('main h1');
  if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
}
function leaveReader(){
  if(screen!=='reader')return;
  if(history.state?.bmScreen==='reader'){
    close();
    history.back();
  }else{
    go('shelf',{replaceHistory:true});
  }
}
function startRead(b,p){
  const from=screen==='notes'?'notes':'shelf';
  book=b;
  page=p??(state.reading[book.id]?.page||0);
  const progress=state.reading[book.id]||={page};
  progress.lastReadAt=Date.now();
  save();
  go('reader',{pushHistory:true,fromScreen:from});
}

function move(delta){
  const nextPage=page+delta;
  const progress=state.reading[book.id]||={};
  progress.lastReadAt=Date.now();
  if(delta>0)state.activity=recordReadingActivity(state.activity,Date.now(),1);
  if(nextPage>=book.scenes.length){
    progress.finished ||= Date.now();
    progress.page=0;
    save();
    go('shelf');
    modal('Story complete',`<p>You finished <b>${safe(book.title)}</b>. Try recalling it now, or come back tomorrow for a memory check.</p><div class="end">${btn('close','Bookshelf')+btn('review','Try recall','primary',book.id)}</div>`);
    return;
  }
  if(nextPage<0)return;
  progress.page=nextPage;
  page=nextPage;
  save();
  close();
  render();
  window.scrollTo({top:0,behavior:'instant'});
  const h=document.querySelector('main h1');
  if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
}

function reveal(tags){
  const hits=state.notes.filter(n=>readScene(n,book,page,tags));
  if(!hits.length)return move(1);
  hits.forEach(n=>Object.assign(n,{box:'open',foundIn:book.id,foundOn:page,where:book.title+' · Scene '+(page+1)}));
  save();render();
  modal('You found a note',`<p>This scene opened ${hits.length===1?'a capsule':hits.length+' capsules'}. You can also find ${hits.length===1?'it':'them'} in Discovered.</p>${hits.map(n=>btn('view',ico(n.audio?'sound':'inbox')+'Open '+safe(n.from)+'’s '+(n.audio?'voice ':'text ')+'note','primary full',state.notes.indexOf(n))).join('')}${btn('advance','Keep reading','textbtn full')}`);
}

function chooseScene(info=''){
  const text=book.scenes[page].join('\n\n');
  modal('What happened here?',`<p>${safe(info)} Choose the closest moment to check for notes. Skip if nothing fits.</p><select id="moment">${themeOptions()}</select><div class="end">${btn('skipscene','Skip')+btn('manual','Check notes','primary')}</div>${ai?`<hr><p class="muted">Send just this finished scene to Sarvam to suggest a moment. Your notes stay here.</p>${btn('classify','Suggest with Sarvam','outline full')}`:''}`)
}
function themeOptions(chosen){return '<option value="">Choose a moment</option>'+Object.entries(themes).map(([k,v])=>`<option value="${k}" ${chosen===k?'selected':''}>${v}</option>`).join('')}

function help(){
  modal('How it works',`<ol><li><b>Leave a note.</b> Record up to 20 seconds or write a memory. Choose a moment, or select a sentence / paragraph bookmark while reading.</li><li><b>Share with a friend.</b> Sign in with Google or Dropbox to create a sender-to-receiver link, use a 24-hour local server link, or download a <code>.marginbook</code> file.</li><li><b>Read at your own pace.</b> Finish a matching scene to open the note, then describe what you remember and reply.</li></ol><p class="muted">${ai?'Optional Sarvam AI tools are enabled.':'Choose a matching moment as you read.'}</p><div class="end">${btn('walkthrough','Open walkthrough','outline')+btn('close','Got it','primary')}</div>`)
}

function hint(n){
  if(!n)return;
  const noteIdx=state.notes.indexOf(n);
  const choices=allBooks().filter(b=>n.anchor?n.anchor.book===b.id:b.tags?.flat().includes(n.theme));
  if(choices.length){
    modal('A note from '+safe(n.from),
      `<p>${n.anchor?'This capsule is pinned to a particular passage.':'Read one of these stories to find a moment your friend chose.'}</p>`+
      choices.map(b=>btn('hintread',ico('book')+safe(b.title),'outline full',b.id+'|'+noteIdx)).join('')+
      `<p class="muted">If you have passed the moment, choosing the story here restarts it. Finish the matching scene to open your note.</p>`);
    return;
  }
  const isSample=n.anchor?.book===sampleBook.id;
  if(isSample){
    modal('A note from '+safe(n.from),
      `<p>This capsule is pinned to <b>${safe(sampleBook.title)}</b>, which isn’t on your shelf yet.</p>`+
      `<p class="muted">Add the sample story to start reading and unlock this note when you reach its scene.</p>`+
      btn('addsample',ico('book')+'Add “'+safe(sampleBook.title)+'” &amp; read','primary full')+
      btn('discover','Browse Discover books','outline full'));
    return;
  }
  modal('A note from '+safe(n.from),
    `<p>${n.anchor?'This capsule is pinned to a book that isn’t on your shelf yet.':'Import or discover a book to find a moment your friend might have picked.'}</p>`+
    btn('discover',ico('book')+'Discover books','primary full')+
    btn('add',ico('plus')+'Import a book','outline full'));
}

function langOptions(chosen = 'en-IN') {
  return SARVAM_LANGUAGES.map(l => `<option value="${l.code}" ${chosen === l.code ? 'selected' : ''}>${safe(l.label)}</option>`).join('');
}

function dataUrlToBlob(dataUrl) {
  const [header, b64] = String(dataUrl).split(',');
  const mime = /^data:([^;]+);base64$/.exec(header)?.[1] || 'audio/webm';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], {type: mime});
}

let personalDraft=null;
function composePersonalNote(anchor=null, existing=null){
  const target=existing||{bookId:anchor.book,page:anchor.page,paragraph:anchor.paragraph??0,line:anchor.line||'',body:''};
  personalDraft={existingId:existing?.id||null,anchor:target};
  const isEdit=Boolean(existing);
  modal(isEdit?'Edit private note':'Add private note',`
    <div class="compose-private-hint"><strong>Private note</strong><span>Stays only in your reader. Notes cannot be shared.</span></div>
    ${target.line?`<blockquote class="pinned-quote">${safe(target.line)}</blockquote>`:''}
    <label for="personal-note-body">Your note</label>
    <textarea id="personal-note-body" rows="5" maxlength="2000" placeholder="Write a thought just for yourself…">${safe(existing?.body||'')}</textarea>
    <p class="error" id="warning" role="alert"></p>
    <div class="end">${isEdit?btn('deletepersonalnote',ico('trash',15)+'Delete','danger',existing.id):''}${btn('close','Cancel')}${btn('savepersonalnote',isEdit?'Save changes':'Save note','primary')}</div>`);
  const input=$('#personal-note-body');
  if(input){input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);}
}

function savePersonalNote(){
  if(!personalDraft)return;
  const body=($('#personal-note-body')?.value||'').trim();
  if(!body)throw Error('Write a note before saving.');
  const now=Date.now();
  if(personalDraft.existingId){
    const target=state.personalNotes.find(x=>x.id===personalDraft.existingId);
    if(target){target.body=body.slice(0,2000);target.updatedAt=now;}
    personalDraft=null;
    save();render();close();tell('Note updated.');
    return;
  }
  const a=personalDraft.anchor;
  state.personalNotes.push({
    id:id(),
    bookId:a.bookId,
    page:Number.isInteger(a.page)?a.page:0,
    paragraph:Number.isInteger(a.paragraph)?a.paragraph:0,
    line:a.line||'',
    body:body.slice(0,2000),
    createdAt:now,
    updatedAt:now
  });
  personalDraft=null;
  save();render();close();tell('Private note saved.');
}

function openPersonalNote(noteId){
  const item=(state.personalNotes||[]).find(x=>x.id===noteId);
  if(!item)return;
  const b=allBooks().find(x=>x.id===item.bookId);
  const meta=[b?b.title:null,`Scene ${item.page+1}`,'Private note · cannot be shared'].filter(Boolean).join(' · ');
  modal('Private note',`
    <small>${safe(meta)}</small>
    ${item.line?`<details open><summary>Passage</summary><blockquote>${safe(item.line)}</blockquote></details>`:''}
    <p class="personal-note-body">${safe(item.body)}</p>
    <div class="row personal-note-actions">
      ${btn('editpersonalnote',ico('edit',15)+'Edit','outline fill',item.id)}
      ${btn('deletepersonalnote',ico('trash',15)+'Delete','danger',item.id)}
    </div>
    ${b?btn('jumpnote',`Go to Scene ${item.page+1}`,'textbtn full',`${item.bookId}:${item.page}`):''}
    ${btn('booknotes','All notes for this book','textbtn full',item.bookId)}`);
}

function openBookNotes(targetBook){
  if(!targetBook)return;
  const list=(state.personalNotes||[])
    .filter(x=>x.bookId===targetBook.id)
    .sort((a,b)=>(a.page-b.page)||(a.paragraph-b.paragraph)||(a.createdAt-b.createdAt));
  modal(`Notes · ${safe(targetBook.title)}`,`
    <div class="compose-private-hint"><strong>Private to you</strong><span>These notes stay in your reader and are never included when you share this book.</span></div>
    ${list.length?`<div class="book-notes-list">${list.map(item=>{
      const excerpt=item.line?(item.line.length>120?item.line.slice(0,120).trimEnd()+'…':item.line):'';
      return `<article class="book-note-card">
        <div class="between book-note-head">
          <button type="button" class="textbtn book-note-scene" data-a="jumpnote" data-v="${safe(`${item.bookId}:${item.page}`)}">Scene ${item.page+1}</button>
          <div class="row book-note-tools">
            <button type="button" class="icon" data-a="editpersonalnote" data-v="${safe(item.id)}" aria-label="Edit note">${ico('edit',15)}</button>
            <button type="button" class="icon" data-a="deletepersonalnote" data-v="${safe(item.id)}" aria-label="Delete note">${ico('trash',15)}</button>
          </div>
        </div>
        ${excerpt?`<small class="book-note-quote">“${safe(excerpt)}”</small>`:''}
        <p class="book-note-text">${safe(item.body)}</p>
      </article>`;
    }).join('')}</div>`:`<p class="muted book-notes-empty">No private notes in this book yet. Select text or click the note icon next to any paragraph to add one.</p>`}
    <div class="end">${btn('close','Close','outline')}</div>`);
}

function compose(anchor=null,replyTo=null){
  draft={anchor,replyTo};voice=null;
  const savedDraft=!replyTo?loadDraft():null;
  const userName=activeUser()?.name;
  const defaultName=!isPlaceholderName(state.name)?state.name:(!isPlaceholderName(userName)?userName:(savedDraft?.sender||''));
  const defaultBody=savedDraft?.body||'';
  const user=activeUser();
  const canCloudSend=Boolean(user && libraryEnabled());
  const parent=replyTo && state.notes.find(n=>n.id===replyTo && n.box==='open');
  modal(replyTo?'Reply in the margin':'Leave a capsule',`
  <p>${replyTo?'Leave a text or voice reply to '+safe(parent?.from || 'the reader')+'’s capsule.':'Create a voice memory or written capsule to share inside a book or send directly to a friend.'}</p>
  ${parent?.anchor?`<blockquote class="pinned-quote">${safe(parent.anchor.line)}</blockquote>`: ''}
  <label for="sender">Your name</label><input id="sender" value="${safe(defaultName)}" maxlength="40" placeholder="First name or nickname" autocomplete="off">
  ${canCloudSend&&!anchor&&!replyTo?`<label for="capsule-recipient">${replyTo?'Send reply to':'Send to friend’s email (optional)'}</label><input id="capsule-recipient" value="${safe(parent?.senderEmail||'')}" type="email" maxlength="120" placeholder="friend@example.com (delivers to their Capsules inbox)" autocomplete="off">`:''}
  <div class="row record"><div id="rec">${btn('record',ico('mic')+'Record voice','primary')}</div>
    <input hidden type="file" id="audiofile" accept="audio/*"><button class="textbtn" id="upload" data-a="upload">${ico('upload',17)} Audio file</button></div>
  <div id="clip"></div><small id="micinfo" aria-live="polite">Up to 20 seconds. You can also leave just text.</small>
  <div class="between body-label-row"><label for="body">Message or transcript</label>${ai?`<button type="button" class="textbtn dictate-btn" id="dictate-btn" data-a="dictate">${ico('mic',15)}Dictate</button>`:''}</div><textarea id="body" rows="3" maxlength="650" placeholder="Remember that day when…">${safe(defaultBody)}</textarea>
  ${defaultBody?`<small class="muted">Draft auto-restored from your last session.</small>`:''}
  ${ai?`<details class="note-tools"><summary>Transcription and translation</summary><div class="sarvam-translate-box"><select id="target-lang" aria-label="Target language">${langOptions('en-IN')}</select><div class="sarvam-inline-actions">${btn('transcribe',ico('sound',16)+'Transcribe','outline')}${btn('translatevoice','Translate voice','outline')}${btn('translatetext','Translate text','outline')}${!anchor&&!replyTo?btn('suggest','Suggest moment','outline'):''}</div></div></details>`:''}
  ${anchor?`<label>Pinned passage</label><blockquote class="pinned-quote">${safe(anchor.line)}</blockquote>`:replyTo?'':`<label for="moment">When should it open?</label><select id="moment">${themeOptions()}</select><small>Works across stories. To pin one paragraph, tap its bookmark while reading.</small>`}
  <p class="error" id="warning" role="alert"></p>
  ${replyTo&&!canCloudSend?`<p>Sign in to send your reply to the original reader.</p>${btn('account','Sign in','outline')}`:''}
  <div class="end">${btn('close','Cancel')+btn('seal',replyTo?'Send reply':'Seal capsule','primary')}</div>`);
  const heading=dlg.querySelector('#dialog-title');
  heading.tabIndex=-1;
  heading.focus({preventScroll:true});
  dlg.scrollTop=0;
  if(!replyTo){
    const sEl=$('#sender'), bEl=$('#body');
    const persistDraft=()=>saveDraft({sender:sEl?.value||'',body:bEl?.value||''});
    sEl?.addEventListener('input',persistDraft);
    bEl?.addEventListener('input',persistDraft);
  }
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
    const durationSec=Number.isFinite(sample.duration)&&sample.duration>0?Math.min(30,Math.round(sample.duration*10)/10):Math.min(20,Math.max(1,Math.round(file.size/8000)));
    const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob)});
    if(ticket!==recSession)return;
    voice={data,blob,durationSec};$('#clip').innerHTML=audioHtml({audio:data});$('#upload').hidden=true;
    $('#rec').innerHTML=btn('discard',ico('trash',17)+'Remove audio','outline');
    $('#micinfo').textContent=`${durationSec}s clip ready. Listen before sealing.`;
    $('#warning').textContent='';
  }finally{URL.revokeObjectURL(url)}
}

let dictateRec=null;
async function dictateIntoBody(button){
  if(dictateRec?.state==='recording'){dictateRec.stop();return;}
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
    warn('Voice dictation is unavailable in this browser. Type your note instead.');return;
  }
  const bodyEl=$('#body');if(!bodyEl)return;
  const ticket=recSession;
  let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});}
  catch{warn('Allow microphone access to dictate into your note.');return;}
  const chunks=[];
  const rec=new MediaRecorder(stream);
  dictateRec=rec;
  const timer=setTimeout(()=>{if(rec.state==='recording')rec.stop();},18000);
  if(button){button.innerHTML=ico('stop',14)+'Stop dictating';button.classList.add('is-recording');}
  rec.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
  rec.onstop=async()=>{
    clearTimeout(timer);stream.getTracks().forEach(t=>t.stop());dictateRec=null;
    if(button){button.classList.remove('is-recording');button.disabled=true;button.textContent='Transcribing…';}
    try{
      const type=(rec.mimeType||'audio/webm').split(';')[0].toLowerCase();
      const blob=new Blob(chunks,{type});
      if(!blob.size||ticket!==recSession)return;
      const res=await fetch('/api/transcribe',{method:'POST',headers:{'Content-Type':type,'X-BM-Request':'1','X-BM-Mode':'codemix'},body:blob,signal:AbortSignal.timeout(22000)});
      const data=await res.json().catch(()=>({}));
      if(!res.ok)throw Error(data.error||'Could not transcribe dictation.');
      const text=String(data.transcript||'').trim();
      if(text&&$('#body')){
        const cur=$('#body').value.trim();
        $('#body').value=(cur?cur+' ':'')+text;
        $('#body').value=$('#body').value.slice(0,650);
        $('#body').dispatchEvent(new Event('input',{bubbles:true}));
      }
    }catch(err){if(ticket===recSession)warn(err.message||'Dictation failed.');}
    finally{if(button&&document.body.contains(button)){button.disabled=false;button.innerHTML=ico('mic',15)+'Dictate';}}
  };
  rec.start();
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

async function post(path,body,extraHeaders={}){
  const isAudio=body instanceof Blob;
  const response=await fetch('/api/'+path,{method:'POST',body:isAudio?body:JSON.stringify(body),
    headers:{'Content-Type':isAudio?body.type:'application/json','X-BM-Request':'1',...extraHeaders},signal:AbortSignal.timeout(21000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    const wait=response.status===429?(data.retryAfter||response.headers.get('Retry-After')):null;
    throw Error(wait?`Too many requests. Try again in ${wait}s.`:(data.error||'Service unavailable. Choose manually.'));
  }
  return data;
}

async function aiStep(act,el){
  const ticket=recSession;
  const original=el.innerHTML;el.disabled=true;el.textContent='Checking…';busy=true;
  try{
    if(act==='transcribe'||act==='translatevoice'){
      if(!voice)throw Error('Record a message or add audio first.');
      const target=$('#target-lang')?.value||'en-IN';
      const old=$('#body').value;
      const headers=act==='translatevoice'?{'X-BM-Mode':'translate','X-BM-Target':target}:{};
      const r=await post('transcribe',voice.blob,headers);
      if(ticket===recSession){
        if(r.transcript.length>650||old!==$('#body').value)throw Error('The transcript is too long or your note changed. Keep the current text or try again.');
        if(!old||confirm('Replace the current text with the result?'))$('#body').value=r.transcript;
        $('#warning').textContent='';
      }
      return;
    }
    if(act==='translatetext'){
      const text=$('#body').value.trim();
      if(!text)throw Error('Type or transcribe a message first.');
      const target=$('#target-lang')?.value||'en-IN';
      const r=await post('translate',{text,target});
      if(ticket===recSession){
        if(r.translatedText.length>650)throw Error('Translated text is longer than 650 characters.');
        $('#body').value=r.translatedText;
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
    feedback.textContent=`Suggested from “${match.quote}”. Check the selected moment.`;
    $('.suggestion')?.remove();$('#moment').after(feedback);
    if($('#warning'))$('#warning').textContent='';
  }catch(e){if(ticket===recSession)warn(e.message||'Try manual mode.')}
  finally{if(ticket===recSession)busy=false;el.disabled=false;el.innerHTML=original}
}

async function seal(){
  if(busy||recorder||(!voice&&!$('#rec button')))throw Error('Finish the current recording or request first.');
  const from=$('#sender').value.trim(),body=$('#body').value.trim(),theme=$('#moment')?.value;
  if(!from)throw Error('Add your name or a nickname.');
  if(!body&&!voice)throw Error('Record something or write a message.');
  if(!draft.replyTo&&!draft.anchor&&!validTheme(theme))throw Error('Choose a moment for your note.');
  const recipientEmail=$('#capsule-recipient')?.value.trim().toLowerCase()||'';
  if(recipientEmail && $('#capsule-recipient') && !$('#capsule-recipient').validity.valid)throw Error('Enter a valid recipient email.');
  const n={id:id(),box:'outgoing',from,body,audio:voice?.data,theme,...(recipientEmail?{recipientEmail}:{}),...draft};
  const rawPacket=packet(n,state.books);
  if(n.replyTo){
    if(!activeUser() || !libraryEnabled())throw Error('Sign in to send your reply directly to the original reader.');
    busy=true;
    const sendButton=dlg.querySelector('[data-a="seal"]');
    if(sendButton){sendButton.disabled=true;sendButton.textContent='Sending…';}
    try{
      const result=await saveCloudCapsule(activeUser().provider,{id:n.id,packet:rawPacket,recipientEmail:recipientEmail||undefined,box:'outgoing'});
      if(!result.delivered)throw Error('Reply delivery could not be confirmed. Please try again.');
      n.synced=true;n.delivered=true;
    }finally{
      busy=false;
      if(sendButton){sendButton.disabled=false;sendButton.textContent='Send reply';}
    }
  }
  state.name=from;state.notes.push(n);if(!n.replyTo)clearDraft();save();voice=null;
  const user=activeUser();
  const cloudSync=Boolean(user && libraryEnabled());
  if(cloudSync && !n.replyTo){
    saveCloudCapsule(user.provider,{id:n.id,packet:rawPacket,recipientEmail:recipientEmail||undefined,box:'outgoing'})
      .then(res=>{
        n.synced=true;
        save();
        render();
        if(res.delivered)tell(`Capsule sent to ${recipientEmail}!`);
      })
      .catch(()=>tell('Saved locally. Will sync to your account when online.'));
  }
  const k=state.notes.length-1;draft=null;render();
  modal(n.replyTo?'Reply sent':(recipientEmail?'Capsule sent':'Capsule sealed'),`<p>${n.replyTo?'Your reply has been delivered to the original reader’s Capsules inbox.' : cloudSync?(recipientEmail?`Saved to your account and sent to <b>${safe(recipientEmail)}</b>. They will see it in their Capsules tab when they sign in.`:'Saved to your browser and synced to your account.'):'Saved under Created. No message has been sent yet.'}</p>
    ${n.anchor?btn('share',ico('upload')+'Share with book','primary full',n.anchor.book):''}
    ${n.replyTo?'':btn('try','Try it here','outline full',k)}${btn('close','Done','textbtn full')}`)
}

function openNote(k){
  const n=state.notes[k];if(!n||n.box==='waiting')return;
  if(n.replyTo && n.box==='open' && !n.replySeen){n.replySeen=true;save();render();}
  const sent=n.box==='outgoing';
  const original=n.replyTo&&state.notes.find(m=>m.id===n.replyTo&&m.box===(sent?'open':'outgoing'));
  modal((n.replyTo?'Reply':'Capsule')+' from '+safe(n.from),`
    <small>${safe(n.where||(sent?'Created on this device':n.replyTo?'In reply to your capsule':'Discovered'))}</small>
    ${n.anchor?`<details><summary>Pinned passage</summary><blockquote>${safe(n.anchor.line)}</blockquote></details>`:''}
    ${audioHtml(n)}${n.body?`<blockquote>${safe(n.body)}</blockquote>`:''}
    ${ai&&(n.body||n.audio)?`<div class="sarvam-translate-box"><select id="note-target-lang" aria-label="Translate capsule to">${langOptions('en-IN')}</select><div class="sarvam-inline-actions">${n.body?btn('translatenote','Translate text','outline',k):''}${n.body?btn('listennote',ico('sound',16)+'Listen','outline',k):''}${n.audio?btn('translaterecorded',ico('sound',16)+'Translate voice','outline',k):''}</div><div id="note-translation"></div><div id="note-audio"></div></div>`:''}
    ${!n.replyTo?state.notes.map((reply,index)=>reply.replyTo===n.id?btn('view',safe(reply.box==='outgoing'?'Your reply':'Reply from '+reply.from),'outline full',index):'').join(''):''}
    ${original?`<details><summary>Original capsule</summary>${original.anchor?`<blockquote>${safe(original.anchor.line)}</blockquote>`:''}${audioHtml(original)}<p>${safe(original.body)}</p></details>`:''}
    ${sent&&n.replyTo?(n.delivered?'<p>Reply delivered</p>':`<p>Your reply will return to the original reader’s account.</p>${btn('sendreply','Send reply','primary full',k)}`):''}
    ${sent?`<p>${safe(n.anchor?'Pinned to “'+n.anchor.line+'”':themes[n.theme]||'Reply to a friend')}</p><small>Exported files contain the message in clear text and the recording when present.</small>${btn('export',ico('download')+'Export file',n.replyTo?'outline full':'primary full',k)}
      ${n.anchor&&allBooks().some(b=>b.id===n.anchor.book)?btn('share','Share with book','outline full',n.anchor.book):''}
      ${n.replyTo||state.notes.some(m=>m.id===n.id&&m.box!=='outgoing')?'':btn('try','Try it here','outline full',k)}`:
    n.replyTo?'':`<p>Leave a reply for the reader who wrote this capsule.</p>
    ${btn('reply',ico('undo')+'Reply in the margin','primary full',k)}
    ${screen==='reader'&&n.foundOn===page&&n.foundIn===book.id?btn('advance','Continue','textbtn full'):''}`}
    ${btn('remove',ico('trash',15)+'Delete capsule','danger full',k)}`)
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
  if(note.anchor && !state.books.some(b=>b.id===note.anchor.book)){
    const original=originals.find(o=>o.id===note.anchor.book);
    if(original)state.books.unshift({...original,words:countWords(original.scenes)});
  }
  state.notes=receive(state.notes,note);save();filter=note.box;go('notes');
  if(note.replyTo)openNote(state.notes.length-1);
  else hint(note);
}

async function loadStarterText(file){
  const bundled=document.getElementById('starter-books');
  if(bundled){
    try{const hit=JSON.parse(bundled.textContent)?.[file];if(hit)return hit;}catch{}
  }
  const response=await fetch(new URL('books/'+file,document.baseURI),{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('Could not download this book. Please try again.');
  return response.text();
}

async function upgradeStarterBooks(){
  const outdated=discoverBooks.filter(entry=>
    entry.file &&
    state.books.some(item=>item.id===entry.id && needsGutenbergCleanup(item,entry)) &&
    !state.notes.some(note=>note.anchor?.book===entry.id)
  );
  if(!outdated.length)return;
  let updated=false;
  for(const entry of outdated){
    try{
      const raw=await loadStarterText(entry.file);
      if(!raw.includes('*** START OF THE PROJECT GUTENBERG EBOOK'))continue;
      const scenes=paginateBook(formatGutenbergBook(raw,entry));
      if(!scenes.length)continue;
      const index=state.books.findIndex(item=>item.id===entry.id);
      if(index===-1)continue;
      state.books[index]={...state.books[index],scenes,words:countWords(scenes)};
      const progress=state.reading[entry.id];
      if(progress && progress.page>=scenes.length)progress.page=0;
      if(book?.id===entry.id){book=state.books[index];if(page>=scenes.length)page=0;}
      updated=true;
    }catch{}
  }
  if(updated){await save({skipCloudPush:true});render();}
}

function discover(){
  shareView('Discover books',DiscoverBooks,{
    books:state.books,
    onRead:bookId=>{const target=state.books.find(item=>item.id===bookId);if(target)startRead(target);},
    onAdd:async entry=>{
      if(state.books.some(item=>item.id===entry.id))return;
      let scenes;
      if(entry.sample)scenes=sampleBook.scenes;
      else{
        const text=await loadStarterText(entry.file);
        if(!text.includes('*** START OF THE PROJECT GUTENBERG EBOOK'))throw Error('This book file is unavailable. Please try again.');
        scenes=paginateBook(formatGutenbergBook(text,entry));
      }
      if(!scenes.length)throw Error('This book has no readable text.');
      if(state.books.some(item=>item.id===entry.id))return;
      state.books.unshift({id:entry.id,title:entry.title,author:entry.author,scenes,words:countWords(scenes),intro:entry.description,sourceFormat:'TXT',sourceUrl:entry.source,genre:entry.category});
      await save();render();tell('Added '+entry.title+' to your library.');
    }
  });
}

function newBook(){
  shareView('Import book', ImportModal, {
    aiEnabled: ai,
    onImportBook: ({title, text, author, thumbnail, sourceFormat, precomputed}) => {
      addBook(title, text, author, thumbnail, sourceFormat, precomputed);
    },
    onImportPacket: shared => receiveBook(shared)
  });
}
function setBookLanguage(entry,language,script){
  if(!SARVAM_LANGUAGES.some(item=>item.code===language))throw Error('Choose a supported language.');
  const index=state.books.findIndex(item=>item.id===entry.id);
  if(index<0)return;
  const updated={...state.books[index],language};
  if(script)updated.script=script;
  else delete updated.script;
  state.books[index]=updated;
  if(book?.id===entry.id)book=updated;
  save();render();
}

async function detectBookLanguage(entry,button){
  const sample=entry.scenes.slice(0,2).flat().join(' ').slice(0,800).trim();
  if(sample.length<12)throw Error('This book needs more text for language detection. Choose its language manually.');
  button.disabled=true;
  try{
    const data=await post('detect-language',{text:sample});
    if(!button.isConnected)return;
    setBookLanguage(entry,data.languageCode,data.scriptCode);
    options(state.books.find(item=>item.id===entry.id));
    tell('Book language updated.');
  }finally{button.disabled=false;}
}

function addBook(title,text,author,thumbnail,sourceFormat,precomputed){
  const scenes=precomputed?.scenes || paginateBook(text);
  if(!scenes.length)throw Error('Enter some readable book text.');
  const styles=precomputed?.styles;
  const created={
    id:id(),title,author,scenes,...(styles?{styles}:{}),
    thumbnail,sourceFormat,words:countWords(scenes),intro:bookIntro(scenes),genre:'Imported book'
  };
  state.books.unshift(created);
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
      const {title,text,author,thumbnail,scenes,styles}=await readBookFile(file);
      const ext=file.name.split('.').at(-1).toUpperCase();
      if(ticket===recSession)addBook(title,text,author,thumbnail,ext==='MD'?'MARKDOWN':ext,scenes?{scenes,styles}:undefined);
    }
  } catch(error){
    if(ticket===recSession)warn(error.message);
  } finally {
    element.disabled=false;
  }
}

function receiveBook({book:incoming,notes:incomingNotes,share},{quiet=false}={}){
  const existing=allBooks().find(item=>item.id===incoming.id);
  if(existing && JSON.stringify(existing.scenes)!==JSON.stringify(incoming.scenes)){
    throw Error('A different version of this book is already on your shelf.');
  }
  const importedIds=new Set(state.notes.filter(note=>note.box!=='outgoing').map(note=>note.id));
  const newNotes=incomingNotes.filter(note=>!importedIds.has(note.id));
  if(!existing)state.books.unshift(incoming);
  state.notes.push(...newNotes);
  if(!existing||newNotes.length)save();
  if(quiet){
    render();
    return {added:!existing, existing:Boolean(existing), newNotes:newNotes.length};
  }
  go('shelf');
  const fromLabel=share?.fromName||share?.from;
  tell(newNotes.length ? `Book ready${fromLabel?` from ${fromLabel}`:''}. ${newNotes.length} ${newNotes.length===1?'note':'notes'} to discover while reading.` :
    existing ? 'This book is already on your shelf.' : `Book added${fromLabel?` from ${fromLabel}`:''} to your bookshelf.`);
  if(newNotes.length && existing){
    const first=newNotes.reduce((earlier,note)=>earlier.anchor.page<=note.anchor.page?earlier:note);
    hint(first);
  }
  return {added:!existing, existing:Boolean(existing), newNotes:newNotes.length};
}

function shareView(title,component,props){
  modal(title,'<div id="share-view"></div>');
  unmountShare=mountShare($('#share-view'),component,props);
  dlg.scrollTop=0;
  requestAnimationFrame(()=>{dlg.scrollTop=0;});
}
function openCommandPalette(){
  shareView('Quick search',CommandPalette,{
    books:allBooks(),
    reading:state.reading,
    screen,
    night:Boolean(state.prefs.night),
    cloudEnabled:cloudSupported(),
    aiEnabled:ai,
    onClose:close,
    onSelect:choice=>{
      close();
      if(choice.type==='read'){
        const target=allBooks().find(item=>item.id===choice.id);
        if(target)startRead(target);
      } else if(choice.type==='action'){
        action(choice.name,'',null).catch(err=>warn(err.message));
      }
    }
  });
}
function openProfile(){
  const account=activeUser();
  shareView('Reader profile',ProfileModal,{
    state,
    account,
    cloudEnabled:cloudSupported(),
    saveStatus,
    lastSavedAt,
    onUpdateProfile:patch=>{
      if('name' in patch)state.name=String(patch.name||'').slice(0,40);
      if('bio' in patch)state.bio=String(patch.bio||'').slice(0,120);
      if('dailyGoal' in patch)state.activity=normalizeActivity({...state.activity,dailyGoal:patch.dailyGoal});
      save();
    },
    onOpenCloud:()=>openCloud(),
    onContinueBook:target=>startRead(target),
    onSignOut:account?()=>{disconnect(account.provider);close();render();tell('Signed out.');}:undefined,
    onClose:close
  });
}
function openCloud(initialBook){
  if(cloudSupported())shareView('Account & cloud storage',CloudPanel,{
    books:allBooks(),notes:state.notes,initialBook,onRestore:receiveBook,
    onSignedIn:user=>{syncAccountName(user);render();}
  });
}
function openWalkthrough(){
  const finish=(openImport=false)=>{
    state.walkthroughDone=true;
    save();
    close();
    if(openImport)newBook();
  };
  shareView('Welcome to Borrowed Margins',Walkthrough,{
    onFinish:finish,
    onImportBook:()=>newBook(),
    onSignedIn:user=>{syncAccountName(user);render();}
  });
}
function openSarvam(){
  shareView('Sarvam AI',SarvamPanel,{configured:ai,localCheck:authorServer});
}
function openIncomingLink(){
  const relayMatch=/^#book=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:&key=([A-Za-z0-9_-]{32,64}))?$/.exec(location.hash);
  if(relayMatch){
    shareView('Shared book',SharedBook,{
      token:relayMatch[1],
      encryptionKey:relayMatch[2]||'',
      onSignedIn:user=>{syncAccountName(user);render();},
      onImport:shared=>{
        receiveBook(shared);
        history.replaceState(null,'',location.pathname+location.search);
      }
    });
    return true;
  }
  const cloudShare=parseShareHash(location.hash);
  if(cloudShare){
    shareView('Shared book',SharedBook,{
      cloudShare,
      onSignedIn:user=>{syncAccountName(user);render();},
      onImport:shared=>{
        receiveBook({...shared,share:shared.share||cloudShare});
        history.replaceState(null,'',location.pathname+location.search);
      }
    });
    return true;
  }
  return false;
}
function shareBook(b){
  shareView('Share book',ShareBook,{
    book:b,notes:state.notes.filter(note=>note.box==='outgoing' && note.anchor?.book===b.id),
    origin:shareOrigin,senderName:state.name,
    onSignedIn:user=>{syncAccountName(user);render();},
    onOpenCloud:()=>openCloud(b.id),
    onDownload:raw=>{
      const filename=b.title.replace(/[\u0000-\u001f<>:"/\\|?*]/g,'-').slice(0,80).trim()||'book';
      download(raw,filename+'.marginbook');
      tell('Book file prepared for sharing.');
    }
  });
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
    <details><summary>Book language</summary><label for="book-language">Original language</label>
    <select id="book-language">${langOptions(b.language||'en-IN')}</select>
    ${btn('setbooklang','Save language','outline full',b.id)}
    ${ai?`<p class="muted">Detection sends up to 800 characters from this book to Sarvam.</p>${btn('detectbooklang','Detect language with Sarvam','outline full',b.id)}`:''}</details>
    ${cloudSupported()?btn('cloud','Back up book','outline full',b.id):''}
    ${btn('dropbook','Remove book','danger full',b.id)}`)
}
function prefs(){
  shareView('Reading settings',ReadingPrefs,{
    initialPrefs:state.prefs,
    onUpdate:next=>{
      state.prefs=next;
      save();
      render();
    },
    onClose:close
  });
}
function privacy(){
  modal('Storage & privacy',`<p>Books, progress and notes live in this browser. Cloud backups and shared links upload a readable copy and any notes you select to Google Drive, Dropbox or the local sharing relay. Clearing site data can erase local copies.</p>
  <p>Sealing controls when a message appears. Anyone with the file or shared access can inspect it. Deleting here cannot recall another copy.</p>
  <p>${ai?'Sarvam is configured. Only explicit AI actions send audio, your message text or a finished pasted scene for processing.':'Local mode. Optional Sarvam AI tools appear only with a configured local server.'}</p>
  ${btn('reset','Erase local data','danger full')+btn('close','Close','textbtn full')}`)
}

async function action(a,v,el){
  const b=allBooks().find(x=>x.id===v);
  const n=state.notes[Number(v)];
  switch(a){
    case 'retrysave':await save();break;
    case 'close':close();break;
    case 'shelf':if(screen==='reader'&&history.state?.bmScreen==='reader'&&(history.state?.bmFrom||'shelf')==='shelf')leaveReader();else go('shelf');break;
    case 'discover':discover();break;
    case 'addsample':{
      let target=allBooks().find(item=>item.id===sampleBook.id);
      if(!target){
        target={...sampleBook,words:countWords(sampleBook.scenes),intro:bookIntro(sampleBook.scenes),sourceFormat:'TXT',genre:'Original story'};
        state.books.unshift(target);
        await save();
      }
      startRead(target,0);
      break;
    }
    case 'notifications':openNotifications();pullShareNotifications().then(()=>{if(dlg.open && $('.notif-modal'))openNotifications();});break;
    case 'refreshnotifs':await pullShareNotifications({quiet:false});openNotifications();break;
    case 'opennotif':{
      const item=shareNotifications.find(x=>x.id===v);
      if(!item)break;
      const hash=item.shareKey?`#book=${encodeURIComponent(item.id)}&key=${encodeURIComponent(item.shareKey)}`:`#book=${encodeURIComponent(item.id)}`;
      history.replaceState(null,'',location.pathname+location.search+hash);
      openIncomingLink();
      break;
    }
    case 'dismissnotif':{
      const u=activeUser();
      if(!u||!libraryEnabled())break;
      shareNotifications=shareNotifications.filter(x=>x.id!==v);
      render();openNotifications();
      dismissShareNotification(u.provider,v).catch(()=>{});
      break;
    }
    case 'notes':filter=notes('waiting').length?'waiting':notes('open').length?'open':'outgoing';go('notes');if(activeUser()&&libraryEnabled())pullCloudCapsules({quiet:true});break;
    case 'synccapsules':await pullCloudCapsules({quiet:false});break;
    case 'tab':filter=v;render();break;
    case 'read':if(b)startRead(b);break;
    case 'hintread':{
      const [bid,k]=v.split('|'), story=allBooks().find(x=>x.id===bid);
      const note=state.notes[Number(k)];
      if(!story||!note)break;
      const target=note.anchor ? resolvePassage(note.anchor,story).anchor?.page
        : story.tags?.findIndex((tags,i)=>readScene(note,story,i,tags));
      const progress=state.reading[bid]?.page||0;
      startRead(story,progress>(target??0)?0:progress);break
    }
    case 'setbooklang':if(b){setBookLanguage(b,$('#book-language').value);close();tell('Book language updated.');}break;
    case 'detectbooklang':if(b && ai)await detectBookLanguage(b,el);break;
    case 'options':if(b)options(b);break;
    case 'restart':if(b){state.reading[b.id]={page:0};save();startRead(b,0);}break;
    case 'prev':move(-1);break;
    case 'next':if(book.tags)reveal(book.tags[page]);else if(notes('waiting').some(m=>m.theme&&!m.sample))chooseScene();else reveal([]);break;
    case 'advance':move(1);break;
    case 'skipscene':reveal([]);break;
    case 'manual':if(validTheme($('#moment').value))reveal([$('#moment').value]);else warn('Choose a moment or skip.');break;
    case 'view':openNote(Number(v));break;
    case 'addnote':{
      const paragraph=Number(v), line=book.scenes[page][paragraph];
      composePersonalNote(enrichAnchor({book:book.id,page,paragraph,line,start:0,end:line.length},book));break
    }
    case 'savepersonalnote':savePersonalNote();break;
    case 'viewpersonalnote':openPersonalNote(v);break;
    case 'editpersonalnote':{
      const existing=(state.personalNotes||[]).find(x=>x.id===v);
      if(existing)composePersonalNote(null,existing);
      break;
    }
    case 'deletepersonalnote':{
      if(!confirm('Delete this private note?'))break;
      const target=(state.personalNotes||[]).find(x=>x.id===v);
      state.personalNotes=(state.personalNotes||[]).filter(x=>x.id!==v);
      save();render();
      if(dlg.open && $('.book-notes-list') && target){
        const tb=allBooks().find(x=>x.id===target.bookId);
        if(tb)openBookNotes(tb);else close();
      }else{
        close();
      }
      tell('Private note deleted.');
      break;
    }
    case 'booknotes':{
      const tb=allBooks().find(x=>x.id===v)||book;
      if(tb)openBookNotes(tb);
      break;
    }
    case 'jumpnote':{
      const [bookId,pageStr]=String(v).split(':');
      const targetBook=allBooks().find(x=>x.id===bookId);
      const targetPage=Math.max(0,Math.floor(Number(pageStr)||0));
      if(targetBook){close();startRead(targetBook,targetPage);}
      break;
    }
    case 'pin':{
      const paragraph=Number(v), line=book.scenes[page][paragraph];
      compose(enrichAnchor({book:book.id,page,paragraph,line,start:0,end:line.length},book));break
    }
    case 'reply':compose(null,n.id);break;
    case 'compose':compose();break;
    case 'hint':hint(v===''?(notes('waiting').findLast(note=>!note.sample)||notes('waiting')[0]):n);break;
    case 'help':help();break;
    case 'walkthrough':openWalkthrough();break;
    case 'privacy':privacy();break;
    case 'type':prefs();break;
    case 'theme':state.prefs={...state.prefs,night:!state.prefs.night};save();render();break;
    case 'sarvam':openSarvam();break;
    case 'record':await record();break;
    case 'dictate':await dictateIntoBody(el);break;
    case 'stop':if(recorder?.state==='recording')recorder.stop();break;
    case 'upload':$('#audiofile').click();break;
    case 'discard':resetClip();break;
    case 'sendreply':{
      if(!activeUser() || !libraryEnabled())throw Error('Sign in to send your reply.');
      const recipientEmail='';
      const button=dlg.querySelector('[data-a="sendreply"]');
      button.disabled=true;button.textContent='Sending…';
      try{
        const result=await saveCloudCapsule(activeUser().provider,{id:n.id,packet:packet(n,state.books),recipientEmail:recipientEmail||undefined,box:'outgoing'});
        if(!result.delivered)throw Error('Reply delivery could not be confirmed. Please try again.');
        n.synced=true;n.delivered=true;
        if(recipientEmail)n.recipientEmail=recipientEmail;
        save();render();openNote(Number(v));tell('Reply delivered.');
      }finally{button.disabled=false;button.textContent='Send reply';}
      break;
    }
    case 'seal':await seal();break;
    case 'classify':case 'suggest':case 'transcribe':case 'translatevoice':case 'translatetext':if(!busy)await aiStep(a,el);break;
    case 'translatenote':case 'translaterecorded':{
      if(!n||busy)break;
      const target=$('#note-target-lang')?.value||'en-IN';
      const out=$('#note-translation');
      const audioOut=$('#note-audio');
      const prev=el.innerHTML;
      el.disabled=true;el.textContent='Translating…';busy=true;
      try{
        let text='';
        if(a==='translatenote'){
          const res=await post('translate',{text:n.body,target});
          text=res.translatedText;
        }else{
          const blob=dataUrlToBlob(n.audio);
          const res=await post('transcribe',blob,{'X-BM-Mode':'translate','X-BM-Target':target});
          text=res.transcript;
        }
        if(out){
          out.dataset.text=text;
          out.dataset.lang=target;
          out.innerHTML=`<blockquote class="translated-note">${safe(text)}</blockquote>`;
        }
        if(audioOut)audioOut.innerHTML='';
      }catch(err){warn(err.message);}
      finally{busy=false;el.disabled=false;el.innerHTML=prev;}
      break;
    }
    case 'listennote':{
      if(!n||!n.body||busy)break;
      const target=$('#note-target-lang')?.value||'en-IN';
      const out=$('#note-translation');
      const audioOut=$('#note-audio');
      const cachedText=out?.dataset.lang===target&&out?.dataset.text?out.dataset.text:'';
      const prev=el.innerHTML;
      el.disabled=true;el.textContent='Loading audio…';busy=true;
      try{
        let res;
        if(cachedText){
          res=await post('speak',{text:cachedText.slice(0,2500),language:target});
        }else if(target==='en-IN'){
          res=await post('speak',{text:n.body.slice(0,2500),language:'en-IN'});
        }else{
          res=await post('translate-and-speak',{text:n.body.slice(0,2000),target});
          if(out && res.translatedText){
            out.dataset.text=res.translatedText;
            out.dataset.lang=target;
            out.innerHTML=`<blockquote class="translated-note">${safe(res.translatedText)}</blockquote>`;
          }
        }
        if(typeof res?.audio!=='string'||!res.audio.startsWith('data:audio/')){
          throw Error('No audio returned for this note.');
        }
        if(audioOut && audioOut.isConnected){
          audioOut.innerHTML=`<audio controls autoplay preload="metadata" src="${safe(res.audio)}"></audio>`;
        }
      }catch(err){warn(err.message);}
      finally{busy=false;el.disabled=false;el.innerHTML=prev;}
      break;
    }
    case 'try':importNote(readPacket(packet(n,state.books),state.books));break;
    case 'export':exportNote(Number(v));break;
    case 'add':newBook();break;
    case 'savebook':{
      const title=$('#title').value.trim(),text=$('#paste').value.trim();
      if(!title||!text)throw Error('Enter both a title and book text.');
      addBook(title,text);break
    }
    case 'importbook':await importBook(el);break;
    case 'share':if(b)shareBook(b);break;
    case 'command':openCommandPalette();break;
    case 'profile':openProfile();break;
    case 'cloud':case 'account':openCloud(b?.id);break;
    case 'review':if(b){book=b;quiz=0;answers=[];showQuiz();}break;
    case 'grade':answers.push(v==='yes');quiz++;showQuiz();break;
    case 'dropbook':if(confirm('Remove this story and its progress? Discovered notes will remain.')){state.books=state.books.filter(x=>x.id!==v);state.notes=state.notes.filter(note=>!(note.box==='waiting'&&note.anchor?.book===v));delete state.reading[v];deleteBookTranslationCache(v);save();go('shelf')}break;
    case 'remove':if(confirm('Delete this copy of the capsule?')){
      const removed=state.notes.splice(Number(v),1)[0];
      const u=activeUser();
      const needsCloudDelete=Boolean(removed && (removed.synced || (u && libraryEnabled())));
      const delBox=removed?.box==='outgoing'?'out':'in';
      if(needsCloudDelete)queueCapsuleDelete(removed);
      save();render();
      if(dlg.open)close();
      if(needsCloudDelete && u && libraryEnabled()){
        deleteCloudCapsule(u.provider,removed.id).then(()=>{
          unqueueCapsuleDelete(removed.id,delBox);
          save();
        }).catch(()=>{});
      }
      tell('Capsule deleted.');
    }break;
    case 'reset':if(confirm('Permanently erase all your notes, capsules, stories and progress from this browser?')){state={...hydrateState(null),rev:state.rev,walkthroughDone:true};save({reset:true});book=null;draft=null;personalDraft=null;voice=null;go('shelf')}break;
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
    if(el.id==='audiofile'&&el.files[0]){
      const ticket=recSession;
      busy=true;$('#rec button').disabled=true;$('#upload').disabled=true;
      try{await useClip(el.files[0])}finally{if(ticket===recSession){busy=false;$('#rec button').disabled=false;$('#upload').disabled=false}}
    }
  }catch(err){warn(err.message)}
  finally{if(el.id==='audiofile')el.value=''}
});
function outsideDialog(event){
  const box=dlg.getBoundingClientRect();
  return event.target===dlg && (event.clientX<box.left||event.clientX>box.right||
    event.clientY<box.top||event.clientY>box.bottom);
}
let pressedBackdrop=false;
dlg.addEventListener('pointerdown',event=>{pressedBackdrop=outsideDialog(event);});
dlg.addEventListener('pointercancel',()=>{pressedBackdrop=false;});
dlg.addEventListener('click',event=>{
  if(pressedBackdrop&&outsideDialog(event))close();
  pressedBackdrop=false;
});
dlg.addEventListener('cancel',e=>{e.preventDefault();close()});
function isEditableTarget(el){
  if(!el||!(el instanceof Element))return false;
  if(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="listbox"], [role="option"]'))return true;
  return false;
}
function isInteractiveTarget(el){
  if(!el||!(el instanceof Element))return false;
  return Boolean(el.closest('button, a, summary, [role="button"], [role="tab"]'));
}
const capsuleOrder=['waiting','open','outgoing'];
document.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'){
    e.preventDefault();
    if(dlg.open && dlg.querySelector('.ui-command'))close();
    else openCommandPalette();
    return;
  }
  if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
  if(isEditableTarget(e.target))return;
  const key=e.key;
  if(key!=='ArrowLeft'&&key!=='ArrowRight'&&key!=='Enter'&&key!=='Escape')return;
  if(key==='Escape'){
    if(dlg.open||document.querySelector('[role="listbox"]'))return;
    if(screen==='reader'&&book){
      e.preventDefault();
      leaveReader();
    }
    return;
  }
  if(dlg.open){
    if(dlg.querySelector('.walkthrough')||dlg.querySelector('.ui-command'))return;
    if(key==='Enter'&&!isInteractiveTarget(e.target)){
      const primary=dlg.querySelector('button.primary:not(:disabled)');
      if(primary){e.preventDefault();primary.click();}
    }
    return;
  }
  if(screen==='reader'&&book){
    if(key==='ArrowLeft'){
      if(page>0){e.preventDefault();move(-1);}
      return;
    }
    if(key==='ArrowRight'){
      e.preventDefault();
      action('next','',null).catch(err=>warn(err.message));
      return;
    }
    if(key==='Enter'&&!isInteractiveTarget(e.target)){
      const selBtn=document.querySelector('.selection-note');
      e.preventDefault();
      if(selBtn)selBtn.click();
      else action('next','',null).catch(err=>warn(err.message));
      return;
    }
    return;
  }
  if(screen==='notes'){
    if(key==='ArrowLeft'||key==='ArrowRight'){
      const idx=capsuleOrder.indexOf(filter);
      if(idx>=0){
        const nextIdx=(idx+(key==='ArrowRight'?1:-1)+capsuleOrder.length)%capsuleOrder.length;
        e.preventDefault();
        filter=capsuleOrder[nextIdx];
        render();
      }
      return;
    }
    if(key==='Enter'&&!isInteractiveTarget(e.target)){
      const firstAction=document.querySelector('.list .item button[data-a="view"], .list .item button[data-a="hint"]');
      if(firstAction){e.preventDefault();firstAction.click();}
    }
    return;
  }
  if(screen==='shelf'&&key==='Enter'&&!isInteractiveTarget(e.target)){
    const target=document.querySelector('.library-grid [data-a="read"], .library-empty [data-a="add"]');
    if(target){e.preventDefault();target.click();}
  }
});
window.addEventListener('popstate',event=>{
  if(/^#book=/.test(location.hash)||parseShareHash(location.hash))return;
  if(event.state?.bmScreen==='reader'){
    const target=allBooks().find(x=>x.id===event.state.bmBook);
    if(target){
      book=target;
      page=state.reading[target.id]?.page||0;
      go('reader',{fromHistory:true});
      return;
    }
    go('shelf',{fromHistory:true});
    return;
  }
  if(event.state?.bmScreen==='notes'){
    go('notes',{fromHistory:true});
    return;
  }
  if(screen==='reader'){
    go(event.state?.bmScreen||'shelf',{fromHistory:true});
  }
});
window.addEventListener('pagehide',()=>{if(dlg.open)close();else stopMedia()});
init();
