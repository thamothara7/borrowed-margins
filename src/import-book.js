import { strFromU8, unzipSync } from 'fflate';
import { maxBookText } from '../dist/exchange.js';

export const maxBookFile = 25_000_000;
const maxExpandedBytes = 35_000_000;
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

function parseXml(files, path) {
  if (!Object.hasOwn(files, path)) throw Error('A required chapter or EPUB index is missing.');
  const doc = new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml');
  if (doc.getElementsByTagNameNS('*','parsererror').length) throw Error('The EPUB contains a file that could not be read.');
  return doc;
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
  return parts.join('').trim();
}

async function readEpub(file) {
  let size = 0;
  let files;
  try {
    files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter({name, originalSize}) {
        const keep = /\.(?:xml|opf|xhtml|html|htm)$/i.test(name);
        if (keep && (size += originalSize) > maxExpandedBytes) throw Error('too large');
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
    [item.getAttribute('id'), item.getAttribute('href')]));
  const chapters = [];
  let length = 0;
  for (const entry of manifest.getElementsByTagNameNS('*','itemref')) {
    if (entry.getAttribute('linear') === 'no') continue;
    const href = items.get(entry.getAttribute('idref'));
    if (!href) throw Error('The EPUB refers to a missing chapter.');
    const chapter = parseXml(files, archivePath(href, packageUrl));
    const body = chapter.getElementsByTagNameNS('*','body')[0];
    if (!body) continue;
    const text = chapterText(body);
    length += text.length + 2;
    if (length > maxBookText) throw Error('This book exceeds the 2 million character limit.');
    if (text) chapters.push(text);
  }
  return {
    title: manifest.getElementsByTagNameNS('*','title')[0]?.textContent.trim(),
    author: manifest.getElementsByTagNameNS('*','creator')[0]?.textContent.trim().slice(0,120),
    text: chapters.join('\n\n')
  };
}

export async function readBookFile(file) {
  if (file.size > maxBookFile) throw Error('Choose a book file under 25 MB.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  const fallback = file.name.replace(/\.[^.]+$/, '');
  let result;
  if (extension === 'epub') result = await readEpub(file);
  else if (extension === 'txt') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
      bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    try {
      result = {text: new TextDecoder(encoding,{fatal:true}).decode(bytes)};
    } catch {
      throw Error('Save the text file as UTF-8 and try again.');
    }
  } else throw Error('Choose an EPUB or a plain text (.txt) book.');
  if (!result.text.trim() || result.text.includes('\u0000')) throw Error('This book has no readable text.');
  if (result.text.length > maxBookText) throw Error('This book exceeds the 2 million character limit.');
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
      if (count + line.length > 820) {
        scenes.push(scene);
        scene = [];
        count = 0;
      }
      scene.push(line);
      count += line.length;
      rest = rest.slice(end).trimStart();
    }
  }
  if (scene.length) scenes.push(scene);
  return scenes;
}
