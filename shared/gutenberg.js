const START_RE = /\*\*\*\s*START OF (?:THE )?PROJECT GUTENBERG EBOOK[^\r\n]*\*\*\*/i;
const END_RE = /\*\*\*\s*END OF (?:THE )?PROJECT GUTENBERG EBOOK[^\r\n]*\*\*\*/i;

/**
 * Removes `[Illustration]` and `[Illustration: ...]` blocks, handling nested brackets
 * such as `[_Copyright 1894 by George Allen._]]` without leaving stray `]` characters.
 */
export function stripIllustrationBlocks(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.slice(i).search(/\[Illustration\b/i);
    if (start === -1) {
      out += text.slice(i);
      break;
    }
    const absStart = i + start;
    out += text.slice(i, absStart);
    let depth = 1;
    let j = absStart + 1;
    let closed = false;
    while (j < text.length) {
      const ch = text[j];
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          j++;
          closed = true;
          break;
        }
      }
      j++;
    }
    if (!closed) {
      const paraEnd = text.indexOf('\n\n', absStart);
      j = paraEnd === -1 ? text.length : paraEnd;
    }
    // Trim trailing horizontal spaces on the line removed so blank lines stay tidy.
    while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++;
    if (text[j] === '\n') j++;
    i = j;
  }
  return out;
}

function cleanParagraph(raw) {
  let text = raw
    .replace(/\^\{\s*([^}]+?)\s*\}/g, '$1')
    .replace(/\[_?Copyright\b[^\]\n]*_?\]/gi, '')
    .trim();
  if (!text) return '';

  // Unwrap hard-wrapped Project Gutenberg prose lines while keeping headings on their own line.
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  if (!lines.length) return '';
  if (lines.length === 1) {
    text = lines[0];
  } else {
    const isChapterHead = line => /^(?:CHAPTER|BOOK|PART|VOLUME)\s+[IVXLC\d]+\.?$/i.test(line);
    const joined = [];
    for (let k = 0; k < lines.length; k++) {
      if (k === 0) joined.push(lines[k]);
      else if (isChapterHead(lines[k - 1]) || isChapterHead(lines[k])) joined.push('\n' + lines[k]);
      else joined.push(' ' + lines[k]);
    }
    text = joined.join('');
  }

  // Strip simple `_italic_` emphasis markers used in plain-text Gutenberg editions.
  text = text.replace(/(?<![A-Za-z0-9])_([^_]{1,180}?)_(?![A-Za-z0-9])/g, '$1');
  return text.replace(/[ \t]{2,}/g, ' ').trim();
}

export function formatGutenbergBook(raw, options = {}) {
  const normalized = String(raw || '').replace(/\r\n?/g, '\n');
  const startMatch = START_RE.exec(normalized);
  if (!startMatch) return normalized;

  const bodyStart = startMatch.index + startMatch[0].length;
  const afterStart = normalized.slice(bodyStart);
  const endMatch = END_RE.exec(afterStart);
  const header = normalized.slice(0, startMatch.index).trim();
  let body = (endMatch ? afterStart.slice(0, endMatch.index) : afterStart).trim();
  const footer = endMatch ? afterStart.slice(endMatch.index).trim() : '';

  if (options.startMarker) {
    const markerIndex = body.indexOf(options.startMarker);
    if (markerIndex !== -1) {
      body = body.slice(markerIndex);
      if (options.startHeading) body = `${options.startHeading}\n\n${body}`;
    }
  }

  body = stripIllustrationBlocks(body);
  const cleanedBody = body
    .split(/\n{2,}/)
    .map(cleanParagraph)
    .filter(Boolean)
    .join('\n\n');

  // Keep the full Project Gutenberg header & license intact at the end of the book.
  const license = [header, footer].filter(Boolean).join('\n\n');
  return license ? `${cleanedBody}\n\n${license}` : cleanedBody;
}

export function needsGutenbergCleanup(book, entry) {
  if (!book?.scenes?.length || !entry?.file) return false;
  const sample = book.scenes.slice(0, 4).flat().join('\n');
  if (/\[Illustration\b/i.test(sample)) return true;
  if (/GEORGE ALLEN\s*\n\s*PUBLISHER|CHISWICK PRESS|MILLENNIUM FULCRUM EDITION/i.test(sample)) return true;
  if (entry.startMarker) {
    const firstLine = (entry.startHeading || entry.startMarker.split('\n')[0]).trim();
    const firstScene = (book.scenes[0] || []).join('\n').trim();
    if (/\bContents\b/.test(firstScene) && !firstScene.startsWith(firstLine)) return true;
  }
  return false;
}
