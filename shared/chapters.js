const CHAPTER_LABEL = '(?:CHAPTER|CH\\.?|BOOK|PART|VOLUME|VOL\\.?|ACT|LETTER)';
const NUMERAL = '(?:[IVXLC]+|\\d+)';
const LABELED_RE = new RegExp(
  `^${CHAPTER_LABEL}\\s+${NUMERAL}(?:\\.?$|\\s*[:\\u2014\\u2013-]\\s*\\S.{0,72}$|\\s+\\d{1,3}$)`,
  'i'
);
const NAMED_SECTION_RE = /^(?:PROLOGUE|EPILOGUE|PRELUDE|FOREWORD|AFTERWORD|PREFACE|INTRODUCTION|CONCLUSION|APPENDIX)(?:\s*[:\u2014\u2013-]\s*[A-Za-z0-9][^\n]{0,60})?$/i;

export function isChapterHeading(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 96) return false;
  if (/^["'“‘]/.test(raw)) return false;

  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0 || lines.length > 2) return false;

  const first = lines[0];
  if (lines.length === 2 && (lines[1].length > 72 || (/[.!?]$/.test(lines[1]) && lines[1].split(/\s+/).length > 10))) {
    return false;
  }
  if (/\.{3}|…/.test(first)) return false;
  // Reject dangling separators ("Interlude:", "Aftermath: Albus Dumbledore and -") and long sentences.
  if (/[:\u2014\u2013-]\s*$/.test(first)) return false;
  if (/[!?]$/.test(first) && first.split(/\s+/).length > 8) return false;

  // Labeled headings: "CHAPTER I.", "Chapter 1: A Day of Very Low Probability", "Part II — ...", "Letter 4"
  if (LABELED_RE.test(first)) return true;

  // Named structural sections (skip trailing sentence periods like "Preface: Some text.")
  if (NAMED_SECTION_RE.test(first) && !(first.includes(':') && /\.$/.test(first))) return true;

  // Numbered or Roman numeral titles: "I.", "I. A SCANDAL IN BOHEMIA", "I. A Scandal in Bohemia", "12. The Letter"
  if (/^[IVXLC]{1,6}\.$/.test(first)) return true;
  if (/^(?:[IVXLC]{1,6}|\d{1,3})\.\s+[A-Z][A-Za-z0-9\s,'"’()\-:&]{1,60}$/.test(first) && !/[.!?]$/.test(first)) {
    if (first.split(/\s+/).length <= 10) return true;
  }

  return false;
}

export function detectChapters(book) {
  if (!Array.isArray(book?.scenes) || !book.scenes.length) return [];

  // Prefer native EPUB Table of Contents / heading metadata when captured at import time.
  if (Array.isArray(book.chapters) && book.chapters.length) {
    const valid = book.chapters
      .filter(ch => ch && Number.isInteger(ch.page) && ch.page >= 0 && ch.page < book.scenes.length && typeof ch.label === 'string' && ch.label.trim())
      .map(ch => ({page: ch.page, label: ch.label.trim().slice(0, 96)}));
    if (valid.length) return valid;
  }

  const found = [];
  for (let p = 0; p < book.scenes.length; p++) {
    const scene = book.scenes[p];
    if (!Array.isArray(scene)) continue;

    // Collect candidate headings on this scene. If more than 3 match in a single scene,
    // it's almost certainly a Table of Contents page rather than real chapter starts.
    const candidates = [];
    for (let i = 0; i < scene.length; i++) {
      const styleType = book.styles?.[p]?.[i]?.type;
      const text = String(scene[i] || '').trim();
      if (!text) continue;
      if (styleType === 'h1' || styleType === 'h2') {
        candidates.push({page: p, label: text.replace(/\n+/g, ' · ').slice(0, 80)});
        continue;
      }
      if (isChapterHeading(text)) {
        const cleanFirst = text.replace(/\n+/g, ' — ');
        const hasTitleAlready = /[:\u2014\u2013-]/.test(cleanFirst) || (/\.\s+\S/.test(cleanFirst) && !/^(?:CHAPTER|BOOK|PART|VOLUME)\s+/i.test(cleanFirst));
        const nextLine = String(scene[i + 1] || '').trim();
        const isShortSub = !hasTitleAlready && nextLine && nextLine.length <= 48 && !nextLine.includes('\n') && !/[.!?]$/.test(nextLine);
        const label = isShortSub && !/^[IVXLC]{1,6}\.$/.test(text)
          ? `${cleanFirst} — ${nextLine}`
          : cleanFirst;
        candidates.push({page: p, label: label.slice(0, 80)});
      }
    }

    if (candidates.length >= 1 && candidates.length <= 3) {
      found.push(candidates[0]);
    }
  }

  return found;
}
