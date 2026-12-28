import {parseMarkdownBlocks, paginateMarkdownBlocks} from '../../shared/markdown.js';
import {readPdf} from './pdf-book.js';
import { strFromU8, unzipSync } from 'fflate';
import { maxBookText, maxBookTextLabel } from '../../shared/exchange.js';

export const bookFileTypes='.epub,.pdf,.txt,.md,.markdown,.docx,.marginbook';
export const maxBookFile = 25_000_000;
const maxExpandedBytes = 60_000_000;
const documentBase = 'https://epub.invalid/';
const blocks = new Set(['h1','h2','h3','h4','h5','h6','p','li','blockquote','pre','div','section','article','aside','tr']);
const skip = new Set(['script','style','svg','math','noscript','audio','video','iframe','object','nav','template','img']);

function archivePath(href, base = documentBase) {
  const url = new URL(href, base);
  if (url.origin !== new URL(documentBase).origin || url.username || url.password) {
    throw Error('The EPUB points to content outside the book file.');
  }
  const path = decodeURIComponent(url.pathname.slice(1));
  if (path.split('/').some(part => part === '..' || part === '.') || path.includes('\\')) {
    throw Error('The EPUB contains an invalid file path.');
  }
  return path;
}

function parseXml(files, path, allowHtml = false) {
  if (!Object.hasOwn(files, path)) throw Error('A required chapter or EPUB index is missing.');
  const raw = strFromU8(files[path]);
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  if (!doc.getElementsByTagNameNS('*','parsererror').length) return doc;
  if (allowHtml) {
    const htmlDoc = new DOMParser().parseFromString(raw, 'text/html');
    if (htmlDoc.body) return htmlDoc;
  }
  throw Error('The EPUB contains a file that could not be read.');
}

function chapterText(body) {
  const parts = [];
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      parts.push(node.nodeValue.replace(/\s+/gu, ' '));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const name = node.localName.toLowerCase();
    if (skip.has(name) || node.hasAttribute('hidden')) return;
    if (name === 'br') parts.push('\n');
    if (blocks.has(name)) parts.push('\n\n');
    for (const child of node.childNodes) visit(child);
    if (blocks.has(name)) parts.push('\n\n');
  }
  visit(body);
  return parts.join('').replace(/[ \t]*\n[ \t]*/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

async function readEpub(file) {
  let size = 0;
  let files;
  const archive=new Uint8Array(await file.arrayBuffer());
  try {
    files = unzipSync(archive, {
      filter({name, originalSize, size: compressedSize}) {
        const keep = /\.(?:xml|opf|xhtml|html|htm)$/i.test(name);
        if (keep && (size += Math.max(originalSize || 0, compressedSize || 0)) > maxExpandedBytes) throw Error('too large');
        return keep;
      }
    });
  } catch {
    throw Error('This EPUB could not be unpacked or exceeds the import size limit.');
  }
  const container = parseXml(files, 'META-INF/container.xml');
  const packagePath = container.getElementsByTagNameNS('*','rootfile')[0]?.getAttribute('full-path');
  if (!packagePath) throw Error('The EPUB is missing a reading index.');
  const packageUrl = new URL(packagePath, documentBase);
  const manifest = parseXml(files, archivePath(packagePath));
  const items = new Map(Array.from(manifest.getElementsByTagNameNS('*','item'), item =>
    [item.getAttribute('id'),item]));
  const legacyCover = Array.from(manifest.getElementsByTagNameNS('*','meta'))
    .find(meta=>meta.getAttribute('name')==='cover')?.getAttribute('content');
  const cover = [...items.values()].find(item=>item.getAttribute('properties')?.split(/\s+/u).includes('cover-image'))
    ?? items.get(legacyCover);
  const thumbnail = cover ? await epubCover(archive,cover,packageUrl).catch(()=>undefined) : undefined;
  const tocByPath = new Map();
  const addTocEntry = (href, label, baseUrl) => {
    const cleanLabel = String(label || '').replace(/\s+/gu, ' ').trim();
    if (!href || !cleanLabel) return;
    try {
      const [filePart, fragment = ''] = String(href).split('#');
      const path = archivePath(filePart, baseUrl);
      if (!path) return;
      const list = tocByPath.get(path) || [];
      if (!list.some(entry => entry.fragment === fragment && entry.label === cleanLabel)) {
        list.push({fragment, label: cleanLabel.slice(0, 96)});
        tocByPath.set(path, list);
      }
    } catch {}
  };
  // Parse EPUB 3 nav document (`properties="nav"`).
  const navItem = [...items.values()].find(item => item.getAttribute('properties')?.split(/\s+/u).includes('nav'));
  if (navItem?.getAttribute('href')) {
    try {
      const navPath = archivePath(navItem.getAttribute('href'), packageUrl);
      const navDoc = parseXml(files, navPath, true);
      const navBase = new URL(navPath, documentBase);
      for (const nav of navDoc.getElementsByTagNameNS('*', 'nav')) {
        const epubType = nav.getAttribute('epub:type') || nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '';
        if (epubType && !epubType.split(/\s+/u).includes('toc')) continue;
        for (const link of nav.getElementsByTagNameNS('*', 'a')) {
          addTocEntry(link.getAttribute('href'), link.textContent, navBase);
        }
        if (tocByPath.size) break;
      }
    } catch {}
  }
  // Fallback to EPUB 2 NCX (`toc.ncx`).
  if (!tocByPath.size) {
    const spineTocId = manifest.getElementsByTagNameNS('*', 'spine')[0]?.getAttribute('toc');
    const ncxItem = (spineTocId && items.get(spineTocId))
      || [...items.values()].find(item =>
        item.getAttribute('media-type') === 'application/x-dtbncx+xml'
        || /\.ncx$/i.test(item.getAttribute('href') || '')
      );
    if (ncxItem?.getAttribute('href')) {
      try {
        const ncxPath = archivePath(ncxItem.getAttribute('href'), packageUrl);
        const ncxDoc = parseXml(files, ncxPath, true);
        const ncxBase = new URL(ncxPath, documentBase);
        for (const point of ncxDoc.getElementsByTagNameNS('*', 'navPoint')) {
          const labelEl = [...point.children].find(el => el.localName === 'navLabel');
          const contentEl = [...point.children].find(el => el.localName === 'content');
          addTocEntry(contentEl?.getAttribute('src'), labelEl?.textContent, ncxBase);
        }
      } catch {}
    }
  }

  const firstHeading = root => {
    for (const tag of ['h1', 'h2', 'h3']) {
      const el = root.getElementsByTagNameNS('*', tag)[0];
      const value = el?.textContent?.replace(/\s+/gu, ' ').trim();
      if (value && value.length <= 96) return value;
    }
    return '';
  };

  const chapters = [];
  const allScenes = [];
  const tocEntries = [];
  let length = 0;
  for (const entry of manifest.getElementsByTagNameNS('*','itemref')) {
    if (entry.getAttribute('linear') === 'no') continue;
    const href = items.get(entry.getAttribute('idref'))?.getAttribute('href');
    if (!href) throw Error('The EPUB refers to a missing chapter.');
    const resolvedPath = archivePath(href, packageUrl);
    const chapter = parseXml(files, resolvedPath, true);
    const body = chapter.body || chapter.getElementsByTagNameNS('*','body')[0];
    if (!body) continue;
    const text = chapterText(body);
    length += text.length + 2;
    if (length > maxBookText) throw Error(`This book exceeds the ${maxBookTextLabel} character limit.`);
    if (!text) continue;
    const startPage = allScenes.length;
    const sectionScenes = paginateBook(text);
    if (!sectionScenes.length) continue;
    const pathToc = tocByPath.get(resolvedPath);
    if (pathToc?.length) {
      for (const item of pathToc) {
        let matchedPage = startPage;
        if (item.fragment) {
          const targetEl = [...body.getElementsByTagNameNS('*', '*')].find(
            el => el.getAttribute('id') === item.fragment || el.getAttribute('name') === item.fragment
          );
          const snippet = (targetEl?.textContent || targetEl?.nextElementSibling?.textContent || '')
            .replace(/\s+/gu, ' ').trim().slice(0, 32);
          if (snippet) {
            const idx = sectionScenes.findIndex(scene => scene.join(' ').replace(/\s+/gu, ' ').includes(snippet));
            if (idx >= 0) matchedPage = startPage + idx;
          }
        }
        tocEntries.push({page: matchedPage, label: item.label});
      }
    } else {
      const headingText = firstHeading(body);
      if (headingText) tocEntries.push({page: startPage, label: headingText});
    }
    allScenes.push(...sectionScenes);
    chapters.push(text);
  }
  return {
    title: manifest.getElementsByTagNameNS('*','title')[0]?.textContent.trim(),
    author: manifest.getElementsByTagNameNS('*','creator')[0]?.textContent.trim().slice(0,120),
    thumbnail,
    text: chapters.join('\n\n'),
    ...(allScenes.length ? {scenes: allScenes} : {}),
    ...(tocEntries.length ? {chapters: tocEntries} : {})
  };
}

async function epubCover(archive, item, base) {
  const type=item.getAttribute('media-type');
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(type))return;
  const path=archivePath(item.getAttribute('href'),base);
  const covers=unzipSync(archive,{filter:({name,originalSize,size})=>
    name===path && Math.max(originalSize,size)<=4_000_000});
  if(!covers[path])return;
  const bitmap=await createImageBitmap(new Blob([covers[path]],{type}));
  try {
    const ratio=Math.min(1,480/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    const context=canvas.getContext('2d');
    context.fillStyle='#FBF9F5';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.82);
  } finally {bitmap.close();}
}

async function readDocx(file) {
  const files=unzipSync(new Uint8Array(await file.arrayBuffer()),{
    filter:({name,originalSize,size})=>['word/document.xml','docProps/core.xml'].includes(name)
      && Math.max(originalSize,size)<=maxExpandedBytes
  });
  const body=parseXml(files,'word/document.xml').getElementsByTagNameNS('*','body')[0];
  if(!body)throw Error('The DOCX has no document body.');
  const paragraphs=[];
  let length=0;
  for(const paragraph of body.getElementsByTagNameNS('*','p')){
    let nested = false;
    for (let parent = paragraph.parentElement; parent && parent !== body; parent = parent.parentElement) {
      if (parent.localName === 'p' && parent.namespaceURI === body.namespaceURI) { nested = true; break; }
    }
    if (nested) continue;
    const pieces=[];
    const walker=document.createTreeWalker(paragraph,NodeFilter.SHOW_ELEMENT);
    for(let item=walker.nextNode();item;item=walker.nextNode()){
      if(item.namespaceURI!==paragraph.namespaceURI)continue;
      if(item.localName==='t')pieces.push(item.textContent);
      if(item.localName==='br')pieces.push('\n');
      if(item.localName==='tab')pieces.push(' ');
    }
    const value=pieces.join('').trim();
    if(!value)continue;
    length+=value.length+2;
    if(length>maxBookText)throw Error(`This book exceeds the ${maxBookTextLabel} character limit.`);
    paragraphs.push(value);
  }
  const props=Object.hasOwn(files,'docProps/core.xml')?parseXml(files,'docProps/core.xml'):null;
  const title=props?.getElementsByTagNameNS('*','title')[0]?.textContent.trim();
  const author=props?.getElementsByTagNameNS('*','creator')[0]?.textContent.trim().slice(0,120);
  return {title,author,text:paragraphs.join('\n\n')};
}

export async function readBookFile(file) {
  if (file.size > maxBookFile) throw Error('Choose a book file under 25 MB.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  const fallback = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  let result;
  if (extension === 'epub') result = await readEpub(file);
  else if (extension === 'pdf') result = await readPdf(file);
  else if (extension === 'docx') result = await readDocx(file);
  else if (['txt','md','markdown'].includes(extension)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
      bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    try {
      result = {text: new TextDecoder(encoding,{fatal:true}).decode(bytes)};
    } catch {
      throw Error('Save the text file as UTF-8 and try again.');
    }
  } else throw Error('Choose a PDF, EPUB, DOCX, TXT or Markdown file.');
  if (['md','markdown'].includes(extension)) {
    const parsed = parseMarkdownBlocks(result.text);
    const {scenes, styles} = paginateMarkdownBlocks(parsed.blocks);
    if (!scenes.length) throw Error('This Markdown file has no readable text.');
    const plain = parsed.blocks.map(b => b.text).join('\n\n');
    if (plain.length > maxBookText) throw Error(`This book exceeds the ${maxBookTextLabel} character limit.`);
    return {
      text: plain,
      scenes,
      styles,
      title: (parsed.title || fallback || 'Untitled book').slice(0, 120)
    };
  }
  if (!result.text.trim() || result.text.includes('\u0000')) throw Error('This book has no readable text.');
  if (result.text.length > maxBookText) throw Error(`This book exceeds the ${maxBookTextLabel} character limit.`);
  return {...result, title:(result.title || fallback || 'Untitled book').slice(0,120)};
}

export function paginateBook(text) {
  const scenes = [];
  let scene = [];
  let count = 0;
  for (const paragraph of text.replace(/\r\n?/g,'\n').split(/\n[^\S\n]*\n/u)) {
    let rest = paragraph.trim();
    while (rest) {
      let end = Math.min(780, rest.length);
      if (end < rest.length) {
        const breakAt = rest.slice(0, end).search(/\s+\S*$/u);
        if (breakAt > end / 2) end = breakAt;
        if (/[\uD800-\uDBFF]/u.test(rest[end - 1])) end--;
      }
      const line = rest.slice(0,end).trimEnd();
      const separator = scene.length ? 2 : 0;
      if (scene.length && count + separator + line.length > 820) {
        scenes.push(scene);
        scene = [];
        count = 0;
      }
      if (scene.length) count += 2;
      scene.push(line);
      count += line.length;
      rest = rest.slice(end).trimStart();
    }
  }
  if (scene.length) scenes.push(scene);
  return scenes;
}
