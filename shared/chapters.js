const CHAPTER_LABEL = '(?:CHAPTER|CH\\.?|BOOK|PART|VOLUME|VOL\\.?|ACT|SECTION|LETTER)';
const NUMERAL = '(?:[IVXLC]+|\\d+)';
const LABELED_RE = new RegExp(
  `^${CHAPTER_LABEL}\\s+${NUMERAL}(?:\\.?$|\\s*[:\\u2014\\u2013-]\\s*\\S.{0,72}$|\\s+\\d{1,3}$)`,
  'i'
);
const NAMED_SECTION_RE = /^(?:PROLOGUE|EPILOGUE|PRELUDE|INTERLUDE|AFTERMATH|FOREWORD|AFTERWORD|PREFACE|INTRODUCTION|CONCLUSION|APPENDIX)(?:\s*[:\u2014\u2013-]\s*.{1,72})?$/i;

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
  if (/[!?]$/.test(first) && first.split(/\s+/).length > 8) return false;

  // Labeled headings: "CHAPTER I.", "Chapter 1: A Day of Very Low Probability", "Part II — ...", "Letter 4"
  if (LABELED_RE.test(first)) return true;

  // Named structural sections: "Prologue", "Epilogue: Five Years Later", "Interlude with the Confessor"
  if (NAMED_SECTION_RE.test(first)) return true;
  if (/^(?:Interlude|Omake)\b/i.test(first) && first.length <= 64 && !/[.!?]$/.test(first)) return true;

  // Numbered or Roman numeral titles: "I.", "I. A SCANDAL IN BOHEMIA", "I. A Scandal in Bohemia", "12. The Letter"
  if (/^[IVXLC]{1,6}\.$/.test(first)) return true;
  if (/^(?:[IVXLC]{1,6}|\d{1,3})\.\s+[A-Z][A-Za-z0-9\s,'"’()\-:&]{1,60}$/.test(first) && !/[.!?]$/.test(first)) {
    if (first.split(/\s+/).length <= 10) return true;
  }

  return false;
}

export function detectChapters(book) {
  const found = [];
  if (!Array.isArray(book?.scenes)) return found;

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
        candidates.push({page: p, label: text.replace(/\n+/g, ' · ').slice(0, 72)});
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
      // Avoid listing redundant duplicate entries like a Part header and Chapter right inside one scene.
      found.push(candidates[0]);
    }
  }

  return found;
}
