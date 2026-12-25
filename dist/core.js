import { originals, themes } from './stories.js';
export const id = () => crypto.randomUUID();
export const validTheme = t => typeof t === 'string' && Object.hasOwn(themes,t);
export const dayMs = 86400000;

export function seed() {
  return { rev:0, books:[], reading:{}, notes:[{
      id:'sample', sample:true, box:'waiting',from:'Mira', body:'Remember the day my bus pass ran out? I found a return ticket tucked inside my notebook. You never said a word about it. I knew it was you.', theme:'quiet'
    }], prefs:{size:1,night:false}, name:'' };
}
export function readScene(note,book,page,tags) {
  if(note.box!=='waiting') return false;
  if(note.anchor) return note.anchor.page===page && anchoredPassage(note.anchor, book);
  return validTheme(note.theme) && tags.includes(note.theme);
}
export function due(progress,now) {
  return Boolean(progress?.finished && now - (progress.reviewed || progress.finished) >= dayMs);
}
export function segment(text) {
  // Treat blank lines as paragraphs. Keep Unicode code points intact.
  const pages=[]; let length=0, current=[];
  const push=()=>{if(current.length)pages.push(current);current=[];length=0};
  for(const p of text.trim().replace(/\r\n?/g,'\n').split(/\n\s*\n/)){
    let chunk='';
    for(const word of p.trim().split(/\s+/u)){
      if(chunk && chunk.length+word.length>780){pushPart(chunk); chunk=''}
      if(word.length>780)throw Error('A word is too long. Check the text format.');
      chunk+=(chunk?' ':'')+word;
    }
    if(chunk)pushPart(chunk);
  }
  function pushPart(p){ if(length+p.length>820)push();current.push(p);length+=p.length; }
  push(); return pages;
}
export function anchoredPassage(anchor, book) {
  if (!book || anchor.book !== book.id || !Number.isInteger(anchor.page)) return false;
  const paragraphs = book.scenes[anchor.page];
  if (!paragraphs || typeof anchor.line !== 'string' || !anchor.line.trim()) return false;
  if (anchor.paragraph === undefined && anchor.start === undefined && anchor.end === undefined) {
    return paragraphs.includes(anchor.line);
  }
  const {paragraph, start, end, line} = anchor;
  const text = paragraphs[paragraph];
  return Number.isInteger(paragraph) && typeof text === 'string' &&
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 &&
    end > start && end <= text.length && text.slice(start, end) === line;
}

export const maxAudio=1_500_000;
export const allowedAudio=['audio/webm','audio/mp4','audio/ogg','audio/mpeg','audio/wav','audio/x-wav','audio/x-m4a','audio/aac'];
export function readPacket(raw, books = []) {
  const reject=()=>{throw Error('This is not a valid Borrowed Margins capsule.')};
  if(typeof raw!=='string'||raw.length>2200000)reject();
  let n; try{n=JSON.parse(raw)}catch{reject()}
  if(!n||n.format!=='bm1'||typeof n.id!=='string'||!/^[0-9a-f-]{36}$/i.test(n.id))reject();
  const clean=(t,max)=>{if(typeof t!=='string'||t.length>max)reject();return t.trim()};
  const note={id:n.id,box:'waiting',from:clean(n.from,40),body:clean(n.body,650)};
  if(!note.from || (!note.body && !n.audio)) reject();
  if(n.audio){
    if(typeof n.audio!=='string'||n.audio.length>2000150)reject();
    const [prefix,data,other]=n.audio.split(',');
    if(other!==undefined||!allowedAudio.some(t=>prefix==='data:'+t+';base64')||!data||!/^[A-Za-z0-9+/]+=*$/.test(data)||data.length%4!==0)reject();
    note.audio=n.audio;
  }
  if(n.replyTo){
    if(typeof n.replyTo!=='string'||!/^[0-9a-f-]{36}$/i.test(n.replyTo))reject();
    note.replyTo=n.replyTo;note.box='open';
  } else if(n.anchor) {
    const {book,page,line,paragraph,start,end}=n.anchor;
    const target = [...originals, ...books].find(b => b.id === book);
    if (!target) throw Error('Import the matching book before importing this capsule.');
    if (!anchoredPassage(n.anchor, target)) reject();
    note.anchor={book,page,line,paragraph,start,end};
  } else if(validTheme(n.theme)){note.theme=n.theme}
  else reject();
  return note;
}
export function packet({id,from,body,audio,theme,anchor,replyTo}, books = []){
  const data=JSON.stringify({format:'bm1',id,from,body,audio,theme,anchor,replyTo});
  readPacket(data, books); return data;
}
export function receive(notes,n) {
  if(n.replyTo&&!notes.some(m=>m.id===n.replyTo&&m.box==='outgoing'))throw Error('Import this reply where you made the original capsule.');
  if(notes.some(m=>m.id===n.id && m.box!=='outgoing'))throw Error('This capsule is already on this device.');
  return [...notes,n];
}
export function verifiedEvidence(data,text) {
  // Treat model output as untrusted. A real substring alone does not prove semantic relevance.
  if(!validTheme(data?.theme)||typeof data.quote!=='string'||data.quote.trim().length<4||!text.includes(data.quote))return null;
  return {theme:data.theme,quote:data.quote};
}
