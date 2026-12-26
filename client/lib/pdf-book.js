import {maxBookText, maxBookTextLabel} from '../../shared/exchange.js';
import {paginateMarkdownBlocks} from '../../shared/markdown.js';

function collapseRepeatedHalves(text) {
  const words = text.split(' ');
  if (words.length >= 4 && words.length % 2 === 0) {
    const mid = words.length / 2;
    const first = words.slice(0, mid).join(' ');
    const second = words.slice(mid).join(' ');
    if (first.length >= 12 && first === second) return first;
  }
  return text;
}

function dedupeItems(items) {
  const kept = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item?.str !== 'string') continue;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform ? transform[4] : null;
    const y = transform ? transform[5] : null;
    const trimmed = item.str.trim();
    if (trimmed && x !== null && y !== null) {
      const key = `${Math.round(y / 2)}:${Math.round(x / 3)}:${trimmed}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(item);
  }
  return kept;
}

function extractLines(items) {
  const cleanedItems = dedupeItems(items);
  const lines = [];
  let line = '';
  let lineY = null;
  let lineHeight = 12;
  let prevEndX = null;

  function flushLine() {
    const cleaned = collapseRepeatedHalves(line.replace(/\s+/gu, ' ').trim());
    if (cleaned) {
      // Collapse consecutive identical lines emitted by layered print PDFs.
      const prev = lines[lines.length - 1];
      if (!prev || prev.text !== cleaned || (prev.y !== null && lineY !== null && Math.abs(prev.y - lineY) > lineHeight * 2.5)) {
        lines.push({text: cleaned, y: lineY, height: Math.round(lineHeight * 10) / 10});
      }
    }
    line = '';
    prevEndX = null;
  }

  for (const item of cleanedItems) {
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform ? transform[4] : null;
    const y = transform ? transform[5] : null;
    const height = item.height > 0 ? item.height : (transform ? Math.hypot(transform[2], transform[3]) || 12 : 12);

    if (line && y !== null && lineY !== null && Math.abs(y - lineY) > Math.max(lineHeight, height) * 0.6) {
      flushLine();
    }
    if (!line) {
      lineY = y;
      lineHeight = height;
    } else if (height > lineHeight) {
      lineHeight = height;
    }

    const str = item.str;
    if (str) {
      if (line && !/\s$/u.test(line) && !/^\s/u.test(str)) {
        const gap = x !== null && prevEndX !== null ? x - prevEndX : null;
        if (gap === null || gap > height * 0.09) line += ' ';
      }
      line += str;
    }
    if (x !== null && typeof item.width === 'number') prevEndX = x + item.width;
    else prevEndX = null;

    if (item.hasEOL) flushLine();
  }
  flushLine();
  return lines;
}

function linesToBlocks(lines, bodyHeight = 12) {
  if (!lines.length) return [];
  const blocks = [];
  let current = {text: lines[0].text, height: lines[0].height, y: lines[0].y};

  const pushBlock = item => {
    const isHeading = bodyHeight > 0 && item.text.length <= 120 && !/[.!?…]["'”’)]?$/u.test(item.text);
    let type = 'p';
    if (isHeading) {
      if (item.height >= bodyHeight * 1.55) type = 'h1';
      else if (item.height >= bodyHeight * 1.28) type = 'h2';
      else if (item.height >= bodyHeight * 1.14 && item.text.length <= 80) type = 'h3';
    }
    blocks.push({type, text: item.text});
  };

  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const curr = lines[i];
    const gap = prev.y !== null && curr.y !== null ? Math.abs(prev.y - curr.y) : null;
    const baseHeight = Math.max(prev.height, curr.height, 10);
    const sizeChanged = Math.abs(curr.height - prev.height) > Math.max(prev.height, curr.height) * 0.14;
    const shortEnd = prev.text.length < 52 && /[.!?…]["'”’)]?$/u.test(prev.text) && /^[\p{Lu}\d•\-–—“‘"'(]/u.test(curr.text);
    const newPara = sizeChanged || (gap !== null && gap > baseHeight * 1.45) || shortEnd;

    if (newPara) {
      pushBlock(current);
      current = {text: curr.text, height: curr.height, y: curr.y};
    } else if (/[\p{L}]-\u00AD?$/u.test(current.text) && /^[\p{Ll}]/u.test(curr.text)) {
      current.text = current.text.slice(0, -1) + curr.text;
    } else {
      current.text += ' ' + curr.text;
    }
  }
  pushBlock(current);
  return blocks;
}

export function extractPdfPageText(items) {
  const lines = extractLines(items);
  return linesToBlocks(lines).map(b => b.text).join('\n\n').trim();
}

function isEdgePageNumber(text) {
  return /^\d{1,5}$/.test(text) || /^[ivxlcdm]{1,6}$/i.test(text);
}

function medianHeight(pageLines) {
  const weights = new Map();
  for (const lines of pageLines) {
    for (const line of lines) {
      if (line.text.length < 24) continue;
      const bucket = Math.round(line.height * 2) / 2;
      weights.set(bucket, (weights.get(bucket) || 0) + line.text.length);
    }
  }
  let best = 12;
  let max = -1;
  for (const [height, score] of weights) {
    if (score > max) { max = score; best = height; }
  }
  return best;
}

export async function readPdf(file) {
  if (location.protocol === 'file:') throw Error('Open the hosted or local server edition to import PDFs.');
  const assets = new URL('pdf/', document.baseURI);
  const pdfjs = await import(new URL('pdf.min.mjs', assets).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', assets).href;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(), cMapUrl: new URL('cmaps/', assets).href,
    cMapPacked: true, standardFontDataUrl: new URL('standard_fonts/', assets).href,
    wasmUrl: new URL('wasm/', assets).href, iccUrl: new URL('iccs/', assets).href,
    isEvalSupported: false, stopAtErrors: true
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 1500) throw Error('Choose a PDF with 1,500 pages or fewer.');
    const metadata = (await pdf.getMetadata().catch(() => null))?.info || {};
    const pageLines = [];
    const edgeCounts = new Map();
    let thumbnail;
    let roughLength = 0;

    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      try {
        if (index === 1) thumbnail = await renderCover(page, pdfjs.AnnotationMode.DISABLE).catch(() => undefined);
        const {items} = await page.getTextContent();
        const lines = extractLines(items);
        if (!lines.length) continue;
        if (pdf.numPages >= 5) {
          const top = lines[0].text;
          const bottom = lines[lines.length - 1].text;
          edgeCounts.set(top, (edgeCounts.get(top) || 0) + 1);
          if (bottom !== top) edgeCounts.set(bottom, (edgeCounts.get(bottom) || 0) + 1);
        }
        roughLength += lines.reduce((sum, l) => sum + l.text.length + 1, 0);
        if (roughLength > maxBookText * 1.15) {
          throw Error(`This PDF exceeds the ${maxBookTextLabel} character limit. Try splitting it by chapters.`);
        }
        pageLines.push(lines);
      } finally { page.cleanup(); }
    }

    if (!pageLines.length) throw Error('This PDF has no selectable text. Run OCR before importing it.');

    const bodyHeight = medianHeight(pageLines);
    const repeatThreshold = Math.max(3, Math.floor(pageLines.length * 0.15));
    const blocks = [];
    let length = 0;

    for (const lines of pageLines) {
      const filtered = lines.filter((line, idx) => {
        const atEdge = idx === 0 || idx === lines.length - 1;
        if (!atEdge) return true;
        if (isEdgePageNumber(line.text)) return false;
        if (pdf.numPages >= 5 && (edgeCounts.get(line.text) || 0) >= repeatThreshold && line.text.length <= 80) {
          return false;
        }
        return true;
      });
      if (!filtered.length) continue;
      for (const block of linesToBlocks(filtered, bodyHeight)) {
        length += block.text.length + 2;
        if (length > maxBookText) {
          throw Error(`This PDF exceeds the ${maxBookTextLabel} character limit. Try splitting it by chapters.`);
        }
        blocks.push(block);
      }
    }

    if (!blocks.length) throw Error('This PDF has no selectable text. Run OCR before importing it.');
    const {scenes, styles} = paginateMarkdownBlocks(blocks);
    const title = typeof metadata.Title === 'string' ? metadata.Title.trim() : '';
    const author = typeof metadata.Author === 'string' ? metadata.Author.trim().slice(0, 120) : undefined;
    return {text: blocks.map(b => b.text).join('\n\n'), scenes, styles, title, author, thumbnail};
  } catch (error) {
    if (error.name === 'PasswordException') throw Error('Unlock the PDF before importing it.');
    throw error;
  } finally { await task.destroy(); }
}

async function renderCover(page, annotationMode) {
  const size = page.getViewport({scale: 1});
  const viewport = page.getViewport({scale: 480 / Math.max(size.width, size.height)});
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  await page.render({canvas, viewport, annotationMode}).promise;
  return canvas.toDataURL('image/jpeg', .82);
}
