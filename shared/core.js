import { originals, themes } from './stories.js';
export const id = () => crypto.randomUUID();
export const validTheme = t => typeof t === 'string' && Object.hasOwn(themes,t);
export const dayMs = 86400000;

export function seed() {
  return {
    rev:0,
    books:[],
    reading:{},
    notes:[],
    prefs:{size:1,night:false,margin:'medium'},
    name:'',
    bio:'',
    activity:{days:{},totalScenes:0,dailyGoal:2},
    walkthroughDone:false
  };
}

export function dateKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeActivity(activity) {
  const raw = activity && typeof activity === 'object' ? activity : {};
  const days = raw.days && typeof raw.days === 'object' ? {...raw.days} : {};
  const totalScenes = Number.isFinite(raw.totalScenes) && raw.totalScenes >= 0 ? Math.floor(raw.totalScenes) : 0;
  const dailyGoal = Number.isInteger(raw.dailyGoal) && raw.dailyGoal >= 1 && raw.dailyGoal <= 20 ? raw.dailyGoal : 2;
  return {days, totalScenes, dailyGoal};
}

export function recordReadingActivity(activity, now = Date.now(), scenes = 1) {
  const base = normalizeActivity(activity);
  const key = dateKey(now);
  const inc = Math.max(1, Math.floor(scenes));
  base.days[key] = (Number(base.days[key]) || 0) + inc;
  base.totalScenes += inc;
  // Prune entries older than 365 days so state stays compact.
  const keys = Object.keys(base.days).sort();
  while (keys.length > 365) {
    const oldest = keys.shift();
    delete base.days[oldest];
  }
  return base;
}

export function computeStreak(activity, now = Date.now()) {
  const {days, dailyGoal, totalScenes} = normalizeActivity(activity);
  const activeDates = Object.keys(days).filter(k => (Number(days[k]) || 0) > 0).sort();
  const todayKey = dateKey(now);
  const yesterdayKey = dateKey(now - dayMs);
  const todayScenes = Number(days[todayKey]) || 0;
  const readToday = todayScenes > 0;

  // Compute current streak (forgiving: stays alive if read today or yesterday).
  let current = 0;
  if (readToday || (Number(days[yesterdayKey]) || 0) > 0) {
    let cursor = readToday ? new Date(now) : new Date(now - dayMs);
    while ((Number(days[dateKey(cursor.getTime())]) || 0) > 0) {
      current++;
      cursor = new Date(cursor.getTime() - dayMs);
    }
  }

  // Compute best consecutive streak across recorded history.
  let best = 0;
  let run = 0;
  let prevTime = null;
  for (const key of activeDates) {
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(y, m - 1, d).getTime();
    if (prevTime !== null && Math.round((t - prevTime) / dayMs) === 1) {
      run++;
    } else {
      run = 1;
    }
    if (run > best) best = run;
    prevTime = t;
  }
  if (current > best) best = current;

  const weekdayLetters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const last7Days = [];
  for (let i = 6; i >= 0; i--) {
    const ts = now - i * dayMs;
    const key = dateKey(ts);
    const count = Number(days[key]) || 0;
    last7Days.push({
      key,
      label: weekdayLetters[new Date(ts).getDay()],
      count,
      isToday: i === 0
    });
  }

  return {
    current,
    best,
    todayScenes,
    dailyGoal,
    goalMet: todayScenes >= dailyGoal,
    readToday,
    totalScenes,
    last7Days
  };
}

export function computeReadingStats(state, now = Date.now()) {
  const books = Array.isArray(state?.books) ? state.books : [];
  const reading = state?.reading && typeof state.reading === 'object' ? state.reading : {};
  const notes = Array.isArray(state?.notes) ? state.notes : [];
  let finishedCount = 0;
  let inProgressCount = 0;
  let lastReadBookId = null;
  let lastReadAt = 0;

  for (const b of books) {
    const p = reading[b.id];
    if (!p) continue;
    if (p.finished) finishedCount++;
    else if ((p.page || 0) > 0) inProgressCount++;
    if ((p.lastReadAt || 0) > lastReadAt) {
      lastReadAt = p.lastReadAt;
      lastReadBookId = b.id;
    }
  }

  return {
    booksCount: books.length,
    finishedCount,
    inProgressCount,
    capsulesCreated: notes.filter(n => n.box === 'outgoing').length,
    capsulesDiscovered: notes.filter(n => n.box === 'open').length,
    capsulesWaiting: notes.filter(n => n.box === 'waiting').length,
    lastReadBookId,
    streak: computeStreak(state?.activity, now)
  };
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
const anchorBookId=/^[a-z0-9-]{1,64}$/i;

export function isValidAudioDataUrl(audio){
  if(typeof audio!=='string'||audio.length>2_000_150)return false;
  const [prefix,data,other]=audio.split(',');
  return other===undefined &&
    allowedAudio.some(t=>prefix==='data:'+t+';base64') &&
    Boolean(data) &&
    data.length%4===0 &&
    /^[A-Za-z0-9+/]+=*$/.test(data);
}

export function validateAnchorShape(anchor){
  if(!anchor||typeof anchor!=='object'||Array.isArray(anchor))return null;
  const {book,page,line,paragraph,start,end}=anchor;
  if(typeof book!=='string'||!anchorBookId.test(book))return null;
  if(!Number.isInteger(page)||page<0||page>=30_000)return null;
  if(typeof line!=='string'||!line.trim()||line.length>820)return null;
  const out={book,page,line};
  if(paragraph!==undefined){
    if(!Number.isInteger(paragraph)||paragraph<0||paragraph>=820)return null;
    out.paragraph=paragraph;
  }
  if(start!==undefined||end!==undefined){
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>820||end-start!==line.length){
      return null;
    }
    out.start=start;
    out.end=end;
  }
  return out;
}

export function readPacket(raw, books = []) {
  const reject=()=>{throw Error('This is not a valid Borrowed Margins capsule.')};
  if(typeof raw!=='string'||raw.length>2200000)reject();
  let n; try{n=JSON.parse(raw)}catch{reject()}
  if(!n||n.format!=='bm1'||typeof n.id!=='string'||!/^[0-9a-f-]{36}$/i.test(n.id))reject();
  const clean=(t,max)=>{if(typeof t!=='string'||t.length>max)reject();return t.trim()};
  const note={id:n.id,box:'waiting',from:clean(n.from,40),body:clean(n.body,650)};
  if(!note.from || (!note.body && !n.audio)) reject();
  if(n.audio){
    if(!isValidAudioDataUrl(n.audio))reject();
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
