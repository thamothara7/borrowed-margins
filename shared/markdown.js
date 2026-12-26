import {Lexer} from 'marked';

const safeHref = raw => {
  if (typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
};

function collectInline(tokens, marks, offsetRef) {
  let out = '';
  for (const token of tokens || []) {
    if (token.type === 'image') {
      out += token.text || '';
      continue;
    }
    if (token.type === 'br') {
      out += '\n';
      continue;
    }
    if (token.type === 'strong' && token.tokens) {
      const start = offsetRef.base + out.length;
      const text = collectInline(token.tokens, marks, {base: start});
      out += text;
      if (text.length) marks.push({start, end: start + text.length, kind: 'strong'});
      continue;
    }
    if (token.type === 'em' && token.tokens) {
      const start = offsetRef.base + out.length;
      const text = collectInline(token.tokens, marks, {base: start});
      out += text;
      if (text.length) marks.push({start, end: start + text.length, kind: 'em'});
      continue;
    }
    if (token.type === 'del' && token.tokens) {
      const start = offsetRef.base + out.length;
      const text = collectInline(token.tokens, marks, {base: start});
      out += text;
      if (text.length) marks.push({start, end: start + text.length, kind: 'del'});
      continue;
    }
    if (token.type === 'codespan') {
      const start = offsetRef.base + out.length;
      const text = token.text || '';
      out += text;
      if (text.length) marks.push({start, end: start + text.length, kind: 'code'});
      continue;
    }
    if (token.type === 'link' && token.tokens) {
      const start = offsetRef.base + out.length;
      const text = collectInline(token.tokens, marks, {base: start});
      out += text;
      const href = safeHref(token.href);
      if (text.length && href) marks.push({start, end: start + text.length, kind: 'link', href});
      continue;
    }
    if (token.tokens) {
      out += collectInline(token.tokens, marks, {base: offsetRef.base + out.length});
      continue;
    }
    if (token.type === 'escape') {
      out += token.text || '';
      continue;
    }
    if (token.type === 'html') {
      // Never render imported raw HTML as markup.
      continue;
    }
    out += token.text || token.raw || '';
  }
  return out;
}

export function parseMarkdownBlocks(source) {
  const blocks = [];
  let title = '';

  function walk(tokens) {
    for (const token of tokens || []) {
      if (token.type === 'space' || token.type === 'def' || token.type === 'hr' || token.type === 'html') continue;
      if (token.type === 'heading') {
        const marks = [];
        const text = collectInline(token.tokens, marks, {base: 0}).trim();
        if (!text) continue;
        if (!title && token.depth === 1) title = text.slice(0, 120);
        const type = token.depth <= 1 ? 'h1' : token.depth === 2 ? 'h2' : 'h3';
        blocks.push({type, text, ...(marks.length ? {marks} : {})});
        continue;
      }
      if (token.type === 'code') {
        const text = String(token.text || '').replace(/\r\n?/g, '\n');
        if (!text.trim()) continue;
        blocks.push({type: 'code', text, ...(token.lang ? {lang: String(token.lang).slice(0, 24)} : {})});
        continue;
      }
      if (token.type === 'blockquote') {
        const inner = parseMarkdownBlocks(token.text || '');
        for (const block of inner.blocks) {
          blocks.push({...block, type: 'quote'});
        }
        continue;
      }
      if (token.type === 'list') {
        const lines = [];
        const marks = [];
        let cursor = 0;
        for (let i = 0; i < token.items.length; i++) {
          const item = token.items[i];
          const prefix = token.ordered ? `${(Number(token.start) || 1) + i}. ` : '• ';
          const taskPrefix = item.task ? (item.checked ? '[x] ' : '[ ] ') : '';
          const head = prefix + taskPrefix;
          const itemMarks = [];
          const bodyTokens = item.tokens?.flatMap(t => t.tokens || [t]) || [];
          const text = collectInline(bodyTokens, itemMarks, {base: cursor + head.length}).replace(/\n{2,}/g, ' ').trim();
          if (!text) continue;
          const line = head + text;
          lines.push(line);
          marks.push(...itemMarks);
          cursor += line.length + 1;
        }
        if (lines.length) {
          blocks.push({type: 'list', text: lines.join('\n'), ...(marks.length ? {marks} : {})});
        }
        continue;
      }
      if (token.type === 'table') {
        const rows = [token.header, ...token.rows];
        const lines = rows.map(row => row.map(cell => collectInline(cell.tokens, [], {base: 0}).trim()).join(' | ')).filter(Boolean);
        if (lines.length) blocks.push({type: 'table', text: lines.join('\n')});
        continue;
      }
      const marks = [];
      const text = token.tokens
        ? collectInline(token.tokens, marks, {base: 0}).trim()
        : String(token.text || '').trim();
      if (text) blocks.push({type: 'p', text, ...(marks.length ? {marks} : {})});
    }
  }

  walk(Lexer.lex(String(source || '')));
  return {title, blocks};
}

// Plain-text extraction for word counts, search, and non-styled exchange compatibility.
export function markdownText(source) {
  return parseMarkdownBlocks(source).blocks.map(block => block.text).join('\n\n');
}

export function paginateMarkdownBlocks(blocks) {
  const scenes = [];
  const styles = [];
  let scene = [];
  let sceneStyles = [];
  let count = 0;

  function flush() {
    if (scene.length) {
      scenes.push(scene);
      styles.push(sceneStyles);
      scene = [];
      sceneStyles = [];
      count = 0;
    }
  }

  function pushPart(text, style) {
    const separator = scene.length ? 2 : 0;
    if (scene.length && count + separator + text.length > 820) flush();
    if (scene.length) count += 2;
    scene.push(text);
    sceneStyles.push(style);
    count += text.length;
  }

  for (const block of blocks) {
    let rest = block.text.replace(/\r\n?/g, '\n');
    let offset = 0;
    const blockMarks = block.marks || [];
    while (rest) {
      let end = Math.min(780, rest.length);
      if (end < rest.length) {
        const breakAt = rest.slice(0, end).search(/\s+\S*$/u);
        if (breakAt > end / 2) end = breakAt;
        if (/[\uD800-\uDBFF]/u.test(rest[end - 1])) end--;
      }
      const slice = rest.slice(0, end).trimEnd();
      const sliceEnd = offset + slice.length;
      const marks = blockMarks
        .filter(m => m.end > offset && m.start < sliceEnd)
        .map(m => ({
          start: Math.max(0, m.start - offset),
          end: Math.min(slice.length, m.end - offset),
          kind: m.kind,
          ...(m.href ? {href: m.href} : {})
        }))
        .filter(m => m.end > m.start);
      pushPart(slice, {
        type: block.type || 'p',
        ...(block.lang ? {lang: block.lang} : {}),
        ...(marks.length ? {marks} : {})
      });
      const consumed = rest.slice(end);
      const trimmedStart = consumed.trimStart();
      offset += end + (consumed.length - trimmedStart.length);
      rest = trimmedStart;
    }
  }
  flush();
  return {scenes, styles};
}
