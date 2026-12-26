import { packet, readPacket } from './core.js';
import { originals } from './stories.js';

export const maxBookText = 10_000_000;
export const maxBookTextLabel = `${Math.round(maxBookText / 1_000_000)} million`;
export const maxBookPacket = 30_000_000;
const maxSharedNotes = 100;
const bookIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const formats=new Set(['PDF','EPUB','DOCX','TXT','MARKDOWN']);
const validThumbnail=value=>typeof value==='string' && value.length<=280_000 &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/u.test(value);
const invalid = () => { throw Error('This is not a valid Borrowed Margins book file.'); };

const shareProviders=new Set(['google','dropbox','relay']);
const blockTypes=new Set(['p','h1','h2','h3','quote','code','list','table']);
const markKinds=new Set(['strong','em','del','code','link']);
function validStyleHref(href){
  if(typeof href!=='string')return false;
  try{return ['https:','http:'].includes(new URL(href).protocol);}catch{return false;}
}
function cleanStyles(styles,scenes){
  if(styles===undefined)return undefined;
  if(!Array.isArray(styles)||styles.length!==scenes.length)invalid();
  return styles.map((sceneStyles,pIdx)=>{
    if(!Array.isArray(sceneStyles)||sceneStyles.length!==scenes[pIdx].length)invalid();
    return sceneStyles.map((entry,idx)=>{
      if(!entry||typeof entry!=='object'||!blockTypes.has(entry.type))invalid();
      const textLen=scenes[pIdx][idx].length;
      const out={type:entry.type};
      if(typeof entry.lang==='string'&&entry.lang.length<=24)out.lang=entry.lang;
      if(entry.marks!==undefined){
        if(!Array.isArray(entry.marks)||entry.marks.length>120)invalid();
        out.marks=entry.marks.map(m=>{
          if(!m||!markKinds.has(m.kind)||!Number.isInteger(m.start)||!Number.isInteger(m.end)||
            m.start<0||m.end<=m.start||m.end>textLen)invalid();
          const mark={start:m.start,end:m.end,kind:m.kind};
          if(m.kind==='link'){
            if(!validStyleHref(m.href))invalid();
            mark.href=m.href;
          }
          return mark;
        });
      }
      return out;
    });
  });
}
function cleanShare(share){
  if(share===undefined)return undefined;
  if(!share||typeof share!=='object'||Array.isArray(share))invalid();
  const from=typeof share.from==='string'?share.from.trim():'';
  const fromName=typeof share.fromName==='string'?share.fromName.trim():undefined;
  const to=typeof share.to==='string'?share.to.trim():undefined;
  const provider=typeof share.provider==='string'?share.provider:undefined;
  if(!from||from.length>120)invalid();
  if(fromName!==undefined&&fromName.length>80)invalid();
  if(to!==undefined&&to.length>120)invalid();
  if(provider!==undefined&&!shareProviders.has(provider))invalid();
  return {
    from,
    ...(fromName?{fromName}:{}),
    ...(to?{to}:{}),
    ...(provider?{provider}:{})
  };
}

export function bookPacket(book, notes, share) {
  if (notes.length > maxSharedNotes) throw Error('Choose up to 100 notes to share at a time.');
  const original = originals.find(item => item.id === book.id);
  const reference = original ? {id: original.id} : {
    id: book.id, title: book.title, author: book.author, scenes: book.scenes, thumbnail:book.thumbnail, sourceFormat:book.sourceFormat,
    ...(book.styles ? {styles: cleanStyles(book.styles, book.scenes)} : {})
  };
  const capsules = notes.map(note => JSON.parse(packet(note, [book])));
  const validatedShare = cleanShare(share);
  const payload = {format:'bm-book-1', book:reference, notes:capsules, ...(validatedShare?{share:validatedShare}:{})};
  const raw = JSON.stringify(payload);
  if (new TextEncoder().encode(raw).length > maxBookPacket) {
    throw Error('This book file is too large. Try sharing fewer recordings.');
  }
  readBookPacket(raw);
  return raw;
}

export function readBookPacket(raw) {
  if (typeof raw !== 'string' || raw.length > maxBookPacket) invalid();
  let data;
  try { data = JSON.parse(raw); } catch { invalid(); }
  if (data?.format !== 'bm-book-1' || !Array.isArray(data.notes) || data.notes.length > maxSharedNotes) invalid();

  const source = data.book;
  let book = originals.find(item => item.id === source?.id);
  if (!book) {
    if (typeof source?.id !== 'string' || !bookIdPattern.test(source.id) ||
        typeof source.title !== 'string' || !source.title.trim() || source.title.length > 120 ||
        (source.author !== undefined && (typeof source.author !== 'string' || source.author.length > 120)) ||
        !Array.isArray(source.scenes) || !source.scenes.length || source.scenes.length > 30000) invalid();

    let size = 0;
    for (const scene of source.scenes) {
      if (!Array.isArray(scene) || !scene.length || scene.length > 820) invalid();
      for (const paragraph of scene) {
        if (typeof paragraph !== 'string' || !paragraph.trim() || paragraph.length > 820) invalid();
        size += paragraph.length;
        if (size > maxBookText) invalid();
      }
    }
    const {id, title, author, scenes, thumbnail, sourceFormat, styles} = source;
    if(thumbnail!==undefined && !validThumbnail(thumbnail))invalid();
    if(sourceFormat!==undefined && !formats.has(sourceFormat))invalid();
    const cleanedStyles = cleanStyles(styles, scenes);
    book = {id, title, author, scenes, thumbnail, sourceFormat, ...(cleanedStyles?{styles:cleanedStyles}:{}), genre:'Imported book', intro:bookIntro(scenes)};
    book.words=countWords(scenes);
  }

  const seen = new Set();
  const notes = data.notes.map(value => {
    const note = readPacket(JSON.stringify(value), [book]);
    if (note.replyTo || note.anchor?.book !== book.id || seen.has(note.id)) invalid();
    seen.add(note.id);
    return note;
  });
  const share = cleanShare(data.share);
  return {book, notes, ...(share?{share}:{})};
}

export function bookIntro(scenes) {
  const paragraph = scenes[0][0];
  return paragraph.length > 105 ? paragraph.slice(0, 105).trimEnd() + '…' : paragraph;
}


export function countWords(scenes){
  return scenes.reduce((total,scene)=>total+scene.reduce((count,text)=>count+text.split(/\s+/u).length,0),0);
}
