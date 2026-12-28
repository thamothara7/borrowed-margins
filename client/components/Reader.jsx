import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {countWords} from '../../shared/exchange.js';
import {computeReadingStats, due, enrichAnchor} from '../../shared/core.js';
import {sampleBook} from '../lib/sample-book.js';
import {SARVAM_LANGUAGES, SARVAM_STYLES, SARVAM_VOICES, narrationPreset} from '../../shared/languages.js';
import {paths} from '../lib/icons.js';
import {loadBookTranslationCache, putTranslationCache} from '../lib/translation-cache.js';
import {BlurText} from './reactbits/BlurText.jsx';
import {SplitText} from './reactbits/SplitText.jsx';
import {GlareHover} from './reactbits/GlareHover.jsx';
import {SpotlightCard} from './reactbits/SpotlightCard.jsx';
import {ShinyText} from './reactbits/ShinyText.jsx';
import {FadeContent} from './reactbits/FadeContent.jsx';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';
import {PulseHeart} from './reactbits/PulseHeart.jsx';
import {Skeleton} from './ui/Skeleton.jsx';
import {ReadingStreak} from './ui/ReadingStreak.jsx';
import {Navbar} from './ui/Navbar.jsx';
import {Footer} from './ui/Footer.jsx';
import {AudioPlayer} from './ui/AudioPlayer.jsx';
import {Progress} from './ui/Progress.jsx';
import {LandingHero} from './LandingHero.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';
import {Select} from './ui/Select.jsx';

function Icon({name, size = 19}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === 'more' ? 3.4 : 1.75} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

function Button({action, value, icon, label, children, className = 'outline', ...props}) {
  return <button type="button" className={className} data-a={action} data-v={value}
    aria-label={label} title={label} {...props}>
    {icon && <Icon name={icon}/>}
    {children}
  </button>;
}

function Stamp({locked = true}) {
  return <span className="stamp" aria-hidden="true">
    <Icon name="inbox" size={24}/><i><Icon name={locked ? 'lock' : 'check'} size={13}/></i>
  </span>;
}

function displayTitle(title = '') {
  return String(title).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || title;
}

function displayIntro(intro = '') {
  return String(intro).replace(/^#{1,6}\s+/, '').trim();
}

function BookCover({book}) {
  const color = [...book.title].reduce((sum, char) => sum + char.codePointAt(0), 0) % 4;
  return <span className="cover library-cover" data-color={color} aria-hidden="true">
    {book.thumbnail ? <img src={book.thumbnail} alt="" loading="lazy" decoding="async"/> :
      <span className="cover-type">
        <span>{displayTitle(book.title)}</span>
        {book.author && <small>{book.author}</small>}
      </span>}
  </span>;
}

// React Bits Tilted Card interaction, applied to the cover without moving its hit area.
function tiltCover({currentTarget, clientX, clientY, pointerType}) {
  if (pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = currentTarget.getBoundingClientRect();
  currentTarget.style.setProperty('--tilt-y', ((clientX - rect.left) / rect.width - .5) * 14 + 'deg');
  currentTarget.style.setProperty('--tilt-x', (.5 - (clientY - rect.top) / rect.height) * 14 + 'deg');
}

function resetCover({currentTarget}) {
  currentTarget.style.removeProperty('--tilt-y');
  currentTarget.style.removeProperty('--tilt-x');
}

function BookCard({book, progress = {}, onToggleFavorite}) {
  const percent = progress.finished ? 100 : Math.floor((progress.page || 0) * 100 / book.scenes.length);
  const words = book.words ?? countWords(book.scenes);
  const minutes = Math.max(1, Math.ceil(words / 160));
  const duration = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const title = displayTitle(book.title);
  const detail = book.author || displayIntro(book.intro);
  return <SpotlightCard className="card" spotlightColor="var(--sage)">
    <Button action="read" value={book.id} label={`Read ${title}`} className="pick"
      onPointerMove={tiltCover} onPointerLeave={resetCover} onPointerCancel={resetCover}>
      <GlareHover><BookCover book={book}/></GlareHover>
    </Button>
    <div className="desc">
      <div className="between">
        <span className="meta">{book.sourceFormat === 'MARKDOWN' ? 'MD' : book.sourceFormat || 'Book'} <span className="sep">·</span> {duration}</span>
        <Button action="options" value={book.id} icon="more" label={`Story options for ${title}`} className="tiny"/>
      </div>
      <Button action="read" value={book.id} className="titlelink">{title}</Button>
      <p className="book-detail">{detail}</p>
      <div className="bookfoot">
        {progress.finished
          ? <Button action="review" value={book.id} icon="undo" className="link">{due(progress, Date.now()) ? 'Recall today' : 'Recall story'}</Button>
          : <Button action="read" value={book.id} icon="book" className="link">{progress.lastReadAt || progress.page ? 'Continue' : 'Start reading'}</Button>}
        {percent > 0 && <span className="pct">{percent}%</span>}
        <PulseHeart
          liked={Boolean(progress.favorite)}
          showCount={false}
          size={16}
          corner={8}
          likedColor="var(--green)"
          idleColor="var(--muted)"
          pillColor="transparent"
          textColor="var(--ink)"
          label={progress.favorite ? `Remove ${title} from favorites` : `Favorite ${title}`}
          className="book-fav-btn"
          onChange={next => onToggleFavorite?.(book.id, next)}
        />
        <Button action="share" value={book.id} icon="upload" className="share-icon" label={`Share book · ${title}`}/>
      </div>
      {percent > 0 && <Progress value={percent} max={100} label={`${title} reading progress`} className="book-progress"/>}
    </div>
  </SpotlightCard>;
}

function Shelf({books, state, waiting, cloudEnabled, account, aiEnabled = false, saveStatus = 'saved', lastSavedAt = null, onToggleFavorite}) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('recent');
  const [limit, setLimit] = useState(24);
  const query = search.trim().toLocaleLowerCase();
  const filtered = books.filter(book => {
    if (sort === 'favorites' && !state.reading[book.id]?.favorite) return false;
    return [book.title, book.author].some(value => value?.toLocaleLowerCase().includes(query));
  });
  if (sort === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title));
  const stats = computeReadingStats(state);
  const {streak} = stats;
  const lastBook = stats.lastReadBookId ? books.find(b => b.id === stats.lastReadBookId) : null;
  const [layout, setLayout] = useState(() => {
    try {
      const savedLayout = localStorage.getItem('bm-layout');
      if (savedLayout) return savedLayout === 'list' ? 'list' : 'grid';
      return localStorage.getItem('bm-shelf-view') === 'index' ? 'list' : 'grid';
    }
    catch { return 'grid'; }
  });
  function chooseLayout(next) {
    setLayout(next);
    try { localStorage.setItem('bm-layout', next); } catch {}
  }
  if (sort === 'read' || sort === 'favorites') {
    filtered.sort((a, b) => (state.reading[b.id]?.lastReadAt || 0) - (state.reading[a.id]?.lastReadAt || 0));
  }

  const ownNotes = new Map(state.notes.filter(note => note.box === 'outgoing').map(note => [note.id, note]));
  const replies = state.notes.flatMap((note, index) => {
    const parent = ownNotes.get(note.replyTo);
    if (note.box !== 'open' || note.replySeen || !parent) return [];
    const anchorBook = books.find(book => book.id === parent.anchor?.book);
    return [<div className="notice" key={note.id}>
      <Icon name="inbox"/><div><b>{note.from} replied to your note</b>
      {anchorBook && <small>{displayTitle(anchorBook.title)} · Scene {parent.anchor.page + 1}</small>}</div>
      <Button action="view" value={index} className="link">Read reply</Button>
    </div>];
  });

  if (books.length === 0) {
    return <main className="shell library library-landing">
      {waiting.length > 0 && <section className="notice">
        <Stamp/>
        <div>
          <b><ShinyText>{waiting.length} {waiting.length === 1 ? 'capsule is' : 'capsules are'} waiting.</ShinyText></b>
          <small>Import a matching book or open the hint to discover a note.</small>
        </div>
        <Button action="hint" className="link">See hint</Button>
      </section>}
      {replies}
      <LandingHero aiEnabled={aiEnabled}/>
    </main>;
  }

  return <main className="shell library">
    {replies}
    <div className="shelf-banner">
      <div>
        <div className="shelf-heading">
          <h1><SplitText text="Your library" delay={45}/></h1>
          <span className="library-count">{books.length} {books.length === 1 ? 'book' : 'books'}</span>
        </div>
        <ReadingStreak streak={streak}/>
        {lastBook && !state.reading[lastBook.id]?.finished &&
          <Button action="read" value={lastBook.id} className="resume-link" icon="book">
            Resume <span>{displayTitle(lastBook.title)}</span><Icon name="arrow" size={16}/>
          </Button>}
      </div>
      <div className="valley" aria-hidden="true"/>
    </div>
    {waiting.length > 0 && <section className="notice">
      <Stamp/>
      <div>
        <b><ShinyText>{waiting.length} {waiting.length === 1 ? 'capsule is' : 'capsules are'} waiting.</ShinyText></b>
        <small>Finish a matching scene to open a note.</small>
      </div>
      <Button action="hint" className="link">See hint</Button>
    </section>}
    <FadeContent resetKey="shelf-list">
      <div className="library-filter">
        <label className="find-book">
          <Icon name="search" size={17}/>
          <input id="find-book" type="search" aria-label="Find a book" placeholder="Search title or author" value={search}
            onChange={event => { setSearch(event.target.value); setLimit(24); }}/>
        </label>
        <Select id="sort-books" label="Sort books" value={sort}
          onChange={val => { setSort(val); setLimit(24); }}
          options={[
            {value: 'recent', label: 'Recently added'},
            {value: 'favorites', label: 'Favorites'},
            {value: 'title', label: 'Title'},
            {value: 'read', label: 'Last read'}
          ]}/>
        <div className="layout-toggle" role="group" aria-label="Shelf layout">
          {['grid', 'list'].map(mode => {
            const label = mode === 'grid' ? 'Grid' : 'Index';
            return <button key={mode} type="button" aria-label={label} title={label}
              aria-pressed={layout === mode} onClick={() => chooseLayout(mode)}>
              <Icon name={mode} size={17}/>
            </button>;
          })}
        </div>
        <div className="shelf-actions">
          <Button action="discover" icon="book" label="Discover books"><span>Discover books</span></Button>
          {cloudEnabled && <Button action="cloud" icon="cloud" label={account ? 'Cloud backups' : 'Cloud storage'}>
            <span>{account ? 'Cloud backups' : 'Cloud storage'}</span>
          </Button>}
          <Button action="add" icon="plus" className="primary">Import book</Button>
        </div>
      </div>
      {filtered.length ? <div className={`library-grid layout-${layout}`}>{filtered.slice(0, limit).map((book, idx) =>
        <AnimatedContent key={book.id} delay={idx * 28} distance={10}>
          <BookCard book={book} progress={state.reading[book.id]} onToggleFavorite={onToggleFavorite}/>
        </AnimatedContent>)}</div>
        : <div className="library-empty"><h2>{sort === 'favorites' && !query ? 'No favorite books yet' : 'No matching books'}</h2>
          <Button className="outline" onClick={() => { if (sort === 'favorites' && !query) setSort('recent'); else setSearch(''); }}>
            {sort === 'favorites' && !query ? 'Show all books' : 'Clear search'}
          </Button></div>}
      {filtered.length > limit && <Button className="outline more-books" onClick={() => setLimit(limit + 24)}>Show more books</Button>}
    </FadeContent>
    <div role="status" className={`autosave-chip ${saveStatus === 'error' ? 'is-error' : ''}`}>
      <span className="autosave-dot" aria-hidden="true"/>
      {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save issue' : lastSavedAt ? 'Auto-saved' : 'Saved'}
    </div>
  </main>;
}

const capsuleTabs = [
  ['waiting', 'Sealed', 'Notes friends share with you appear here until you reach the passage that opens them.'],
  ['open', 'Discovered', 'Finish a scene with a sealed note to open it. You can revisit that note here.'],
  ['outgoing', 'Created', 'Highlight a passage in a book to leave a voice or written note for a friend.']
];

function capsuleSubtitle(note, books) {
  const kind = note.audio ? 'Voice capsule' : 'Written capsule';
  const parts = [kind];
  if (note.box === 'waiting') {
    parts.push('Sealed');
  } else {
    const pinnedBook = note.anchor ? books.find(item => item.id === note.anchor.book) : null;
    if (pinnedBook) {
      parts.push(`${displayTitle(pinnedBook.title)} · Scene ${(note.anchor.page || 0) + 1}`);
    } else if (note.where) {
      parts.push(note.where);
    } else if (note.replyTo) {
      parts.push('Reply received');
    }
    if (note.box === 'outgoing') {
      parts.push(note.synced ? 'Synced to cloud' : 'Local only');
    }
  }
  return parts.join(' · ');
}

function CapsuleList({state, books, filter, account, librarySync}) {
  const tabs = capsuleTabs.map(([key, label, empty]) => ({
    key, label, empty, entries: state.notes.map((note, index) => ({note, index})).filter(({note}) => note.box === key)
  }));
  const selected = tabs.find(tab => tab.key === filter);
  const total = state.notes.length;
  const hasUnsynced = state.notes.some(note => note.box === 'outgoing' && !note.synced);
  return <main className="shell capsule-page">
    <div className="page-head">
      <div>
        <h1><BlurText text="Your capsules"/></h1>
        <p className="capsule-summary">{total > 0 ? `${total} ${total === 1 ? 'capsule' : 'capsules'}` : 'Notes pinned to books or shared with you'}</p>
      </div>
      {account && librarySync && <div className="row actions">
        <Button action="synccapsules" icon="undo">Sync</Button>
      </div>}
    </div>
    <div className="tabs" role="group" aria-label="Filter capsules">{tabs.map(tab =>
      <Button key={tab.key} action="tab" aria-pressed={tab === selected} value={tab.key} className={`tab ${tab === selected ? 'selected' : ''}`}>
        {tab.label}<span>{tab.entries.length}</span>
      </Button>)}</div>
    <FadeContent resetKey={filter} className="list">
      {selected.entries.length ? selected.entries.toReversed().map(({note, index}) => <article className="item" key={note.id}>
        <Stamp locked={note.box === 'waiting'}/>
        <div className="fill">
          <b>{note.replyTo ? 'Reply' : 'Note'} from {note.from}</b>{note.recipientEmail && <small> → {note.recipientEmail}</small>}
          <small className="sub">{capsuleSubtitle(note, books)}</small>
        </div>
        <div className="row">
          <Button action={note.box === 'waiting' ? 'hint' : 'view'} value={index}>{note.box === 'waiting' ? 'See hint' : 'Open'}</Button>
          <Button action="remove" value={index} icon="trash" className="icon" label="Delete capsule"/>
        </div>
      </article>) : <div className="empty">
        <span className="capsule-emblem"><Icon name={filter === 'waiting' ? 'lock' : filter === 'outgoing' ? 'edit' : 'inbox'} size={28}/></span>
        <h2>No {selected.label.toLowerCase()} capsules yet</h2>
        <p>{selected.empty}</p>
        <Button action="shelf" icon="book" className="primary">{filter === 'outgoing' ? 'Open Bookshelf' : 'Go to Bookshelf'}</Button>
      </div>}
    </FadeContent>
    <p className="muted">{account && librarySync
      ? 'Capsules sync automatically with your signed-in account.'
      : librarySync
        ? total === 0
          ? <><button type="button" className="link" data-a="account">Sign in</button> to receive and sync capsules across devices.</>
          : hasUnsynced
            ? <>Some capsules are stored only in this browser. <button type="button" className="link" data-a="account">Sign in to sync</button> them to your account.</>
            : <>Capsules are saved in this browser. <button type="button" className="link" data-a="account">Sign in</button> to sync across devices.</>
        : 'Capsules stay in this browser.'}</p>
  </main>;
}

function selectedPassage(prose, book, page) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const elementFor = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('[data-passage]');
  const first = elementFor(range.startContainer);
  if (!first || !prose.contains(first) || first !== elementFor(range.endContainer)) return null;
  const paragraph = Number(first.dataset.passage);
  const before = document.createRange();
  before.selectNodeContents(first);
  before.setEnd(range.startContainer, range.startOffset);
  const original = range.toString();
  const line = original.trim();
  if (!line) return null;
  const start = before.toString().length + original.length - original.trimStart().length;
  return enrichAnchor({book: book.id, page, paragraph, start, end: start + line.length, line}, book);
}

/**
 * Splits scene paragraphs into ordered sentence spans with character-weight cumulative sums
 * for smooth O(n) audio-narration and keyboard line tracking.
 */
// Estimate relative spoken duration accounting for Indic combining marks and natural punctuation pauses.
function acousticWeight(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return 0;
  // Ignore combining vowel marks/viramas so Indic scripts track syllables closer to speech.
  const baseChars = s.replace(/[\u0300-\u036f\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962-\u0963\u0b82\u0bbe-\u0bcd\u0bd7\u0c00-\u0c04\u0c3e-\u0c56\u0c81-\u0c83\u0cbc-\u0cd6\u0d00-\u0d03\u0d3b-\u0d4d\u0d57]/g, '').length;
  const minorPauses = (s.match(/[,;:]/g) || []).length * 6;
  const breathPauses = (s.match(/[…—–]/g) || []).length * 10;
  const endPause = /[.!?।]["'”’)\]]*$/.test(s) ? 9 : 0;
  // Short interjections still take a minimum spoken beat.
  return Math.max(10, baseChars + minorPauses + breathPauses + endPause);
}

const ABBREV_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Vol|Ch|vs|etc|e\.g|i\.e)\.$/i;

function splitSceneSentences(paragraphs = []) {
  const items = [];
  let total = 0;
  paragraphs.forEach((raw, paragraph) => {
    const text = String(raw || '');
    const regex = /[^.!?\u0964…\n]+(?:[.!?\u0964…]+["'”’)\]]*|$)/g;
    const merged = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      const slice = match[0];
      const trimmed = slice.trim();
      if (!trimmed) continue;
      const lead = slice.length - slice.trimStart().length;
      const start = match.index + lead;
      const end = start + trimmed.length;
      const prev = merged[merged.length - 1];
      if (prev && (ABBREV_RE.test(text.slice(prev.start, prev.end)) || /^[A-Z]\.$/.test(text.slice(prev.start, prev.end)))) {
        prev.end = end;
      } else {
        merged.push({paragraph, start, end});
      }
    }
    let paraTotal = 0;
    for (const seg of merged) {
      const w = acousticWeight(text.slice(seg.start, seg.end));
      total += w;
      paraTotal += w;
      items.push({...seg, weight: w, cumWeight: total, paraCumWeight: paraTotal});
    }
    // Backfill paragraph total so per-paragraph playback maps with exact weighted precision.
    for (let i = items.length - merged.length; i < items.length; i++) {
      items[i].paraTotal = paraTotal;
    }
  });
  return {items, total};
}

function sentenceAtParagraphProgress(items, paragraphIdx, ratio) {
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < items.length; i++) {
    if (items[i].paragraph === paragraphIdx) {
      if (firstIdx < 0) firstIdx = i;
      lastIdx = i;
    }
  }
  if (firstIdx < 0) return null;
  const paraTotal = items[firstIdx].paraTotal || 0;
  if (!paraTotal) return firstIdx;
  const target = Math.max(0, Math.min(1, ratio)) * paraTotal;
  for (let i = firstIdx; i <= lastIdx; i++) {
    if (target <= items[i].paraCumWeight) return i;
  }
  return lastIdx;
}

function splitParagraphWords(raw = '') {
  const text = String(raw || '');
  const words = [];
  let total = 0;
  const re = /\S+/gu;
  let match;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const weight = acousticWeight(match[0]);
    total += weight;
    words.push({text: match[0], norm: match[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), start, end, weight, cumWeight: total});
  }
  return {words, total};
}

function wordAtWeightedRatio(wordData, ratio) {
  if (!wordData?.words?.length || !wordData.total) return null;
  const target = Math.max(0, Math.min(1, ratio)) * wordData.total;
  for (let i = 0; i < wordData.words.length; i++) {
    if (target <= wordData.words[i].cumWeight) return wordData.words[i];
  }
  return wordData.words[wordData.words.length - 1];
}

function wordAtAlignedTime(wordData, alignedWords, currentTime) {
  if (!wordData?.words?.length || !alignedWords?.length) return null;
  let aIdx = -1;
  for (let i = 0; i < alignedWords.length; i++) {
    const w = alignedWords[i];
    if (currentTime >= w.start && currentTime <= w.end + 0.08) {
      aIdx = i;
      break;
    }
    if (currentTime < w.start) {
      aIdx = i > 0 ? i - 1 : 0;
      break;
    }
  }
  if (aIdx < 0) aIdx = alignedWords.length - 1;
  const aligned = alignedWords[aIdx];
  const approx = Math.round((aIdx / Math.max(1, alignedWords.length - 1)) * (wordData.words.length - 1));
  const normTarget = String(aligned.text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (normTarget) {
    const lo = Math.max(0, approx - 3);
    const hi = Math.min(wordData.words.length - 1, approx + 3);
    for (let i = lo; i <= hi; i++) {
      if (wordData.words[i].norm === normTarget) return wordData.words[i];
    }
  }
  return wordData.words[Math.max(0, Math.min(wordData.words.length - 1, approx))];
}

function decodeAudioDataUrl(dataUrl) {
  const [header, b64] = String(dataUrl || '').split(',');
  if (!b64) return null;
  const mime = /^data:([^;]+);base64$/.exec(header)?.[1] || 'audio/mpeg';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], {type: mime});
}

function createTextRange(container, startOffset, endOffset) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let startFound = false;
  let node;
  while ((node = walker.nextNode())) {
    const len = node.textContent.length;
    const end = offset + len;
    if (!startFound && startOffset < end) {
      range.setStart(node, Math.max(0, startOffset - offset));
      startFound = true;
    }
    if (startFound && endOffset <= end) {
      range.setEnd(node, Math.min(len, endOffset - offset));
      return range;
    }
    offset = end;
  }
  return null;
}

function sentenceAtProgress(indexData, ratio) {
  if (!indexData?.items?.length || !indexData.total) return null;
  const clamped = Math.max(0, Math.min(1, ratio));
  const target = clamped * indexData.total;
  for (let i = 0; i < indexData.items.length; i++) {
    if (target <= indexData.items[i].cumWeight) return i;
  }
  return indexData.items.length - 1;
}

function StyledText({text, pins, marks = [], activeRange = null}) {
  // Native highlights paint a Range without splitting text or formatting nodes.
  if(globalThis.CSS?.highlights)activeRange=null;
  const ranges = pins.map(({note}) => [note.anchor.start ?? 0, note.anchor.end ?? text.length]);
  if (!ranges.length && !marks.length && !activeRange) return text;
  const points = [
    0, text.length,
    ...ranges.flat(),
    ...marks.flatMap(m => [m.start, m.end]),
    ...(activeRange ? [activeRange[0], activeRange[1]] : [])
  ];
  const edges = [...new Set(points.filter(n => n >= 0 && n <= text.length))].sort((a, b) => a - b);

  return edges.slice(0, -1).map((start, i) => {
    const end = edges[i + 1];
    const part = text.slice(start, end);
    let node = part;
    const activeMarks = marks.filter(m => start >= m.start && start < m.end);
    for (const mark of activeMarks) {
      if (mark.kind === 'code') node = <code className="md-inline-code">{node}</code>;
      else if (mark.kind === 'strong') node = <strong>{node}</strong>;
      else if (mark.kind === 'em') node = <em>{node}</em>;
      else if (mark.kind === 'del') node = <del>{node}</del>;
      else if (mark.kind === 'link' && mark.href) {
        node = <a className="md-link" href={mark.href} target="_blank" rel="noreferrer noopener">{node}</a>;
      }
    }
    const isTracked = Boolean(activeRange && start >= activeRange[0] && start < activeRange[1]);
    const isPinned = ranges.some(([from, to]) => start >= from && start < to);
    if (isTracked) return <mark key={start} className="bm-active-line">{node}</mark>;
    if (isPinned) return <mark key={start}>{node}</mark>;
    return <React.Fragment key={start}>{node}</React.Fragment>;
  });
}

function isChapterHeading(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length > 64 || trimmed.includes('\n')) return false;
  return /^(?:CHAPTER|BOOK|PART|VOLUME)\s+[IVXLC\d]+\.?$/i.test(trimmed)
    || /^[IVXLC]{1,6}\.\s+[A-Z0-9][A-Z0-9\s,'"’-]{2,48}$/.test(trimmed)
    || /^[IVXLC]{1,6}\.$/.test(trimmed);
}

function detectChapters(book) {
  const found = [];
  if (!Array.isArray(book?.scenes)) return found;
  for (let p = 0; p < book.scenes.length; p++) {
    const scene = book.scenes[p];
    if (!Array.isArray(scene)) continue;
    for (let i = 0; i < scene.length; i++) {
      const styleType = book.styles?.[p]?.[i]?.type;
      const text = String(scene[i] || '').trim();
      if (!text) continue;
      if (styleType === 'h1' || styleType === 'h2') {
        found.push({page: p, label: text.replace(/\n+/g, ' · ').slice(0, 72)});
        break;
      }
      if (isChapterHeading(text)) {
        const nextLine = String(scene[i + 1] || '').trim();
        const isShortSub = nextLine && nextLine.length <= 44 && !nextLine.includes('\n') && !/[.!?]$/.test(nextLine);
        const label = text.replace(/\n+/g, ' · ');
        found.push({page: p, label: isShortSub && !/^[IVXLC]{1,6}\.$/.test(text) ? `${label} — ${nextLine}` : label});
        break;
      }
    }
  }
  return found;
}

function ParagraphBlock({text, style, pins, index, activeRange = null}) {
  const type = style?.type || 'p';
  const content = <span data-passage={index}><StyledText text={text} pins={pins} marks={style?.marks} activeRange={activeRange}/></span>;
  if (type === 'code') {
    return <pre className="md-code" data-lang={style?.lang || undefined}><code>{content}</code></pre>;
  }
  if (type === 'h1') return <p className="md-h1">{content}</p>;
  if (type === 'h2') return <p className="md-h2">{content}</p>;
  if (type === 'h3') return <p className="md-h3">{content}</p>;
  if (type === 'quote') return <p className="md-quote">{content}</p>;
  if (type === 'list') return <p className="md-list">{content}</p>;
  if (type === 'table') return <p className="md-table">{content}</p>;
  if (isChapterHeading(text)) return <p className="prose-chapter-head">{content}</p>;
  return <p>{content}</p>;
}

// Keep recent narration available when a reader returns from the shelf.
const recentNarration = new Map();
let recentNarrationSize = 0;
function rememberNarration(key, audio) {
  if (recentNarration.has(key) || audio.length > 4_000_000) return;
  while (recentNarrationSize + audio.length > 4_000_000) {
    const oldest = recentNarration.keys().next().value;
    recentNarrationSize -= recentNarration.get(oldest).length;
    recentNarration.delete(oldest);
  }
  recentNarration.set(key, audio);
  recentNarrationSize += audio.length;
}

function Reader({book, page, state, waiting, aiEnabled, onSelection, onToggleFavorite, onJump}) {
  const prose = useRef(null);
  const selectionRef = useRef(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState(String(page + 1));
  const [tocOpen, setTocOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const chapters = React.useMemo(() => detectChapters(book), [book]);
  const [detectedLang, setDetectedLang] = useState(book.language || '');

  useEffect(() => {
    const onKeyDown = event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="listbox"]')) return;
      if (document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key === 'f' && !event.shiftKey) {
        event.preventDefault();
        setTocOpen(false);
        setFocusMode(prev => !prev);
      } else if (key === 'c' && !event.shiftKey && chapters.length > 0) {
        event.preventDefault();
        setFocusMode(false);
        setTocOpen(prev => !prev);
      } else if (event.key === 'Escape') {
        if (tocOpen) {
          event.preventDefault();
          event.stopPropagation();
          setTocOpen(false);
        } else if (audioMenuOpen) {
          event.preventDefault();
          event.stopPropagation();
          setAudioMenuOpen(false);
        } else if (focusMode) {
          event.preventDefault();
          event.stopPropagation();
          setFocusMode(false);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [tocOpen, focusMode, audioMenuOpen, chapters.length]);
  const bookLang = detectedLang || book.language || 'en-IN';
  const [targetLang, setTargetLang] = useState(() => (book.language === 'ta-IN' ? 'en-IN' : 'ta-IN'));
  const [translations, setTranslations] = useState({});
  const [transliterations, setTransliterations] = useState({});
  const [listenLanguage,setListenLanguage]=useState(null);
  const [showTranslated, setShowTranslated] = useState(false);
  const [showRoman, setShowRoman] = useState(false);
  const [transliterating, setTransliterating] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState('');
  const [speaker, setSpeaker] = useState('simran');
  const [narrationStyle, setNarrationStyle] = useState(() => {
    try { return localStorage.getItem('bm-narration-style') || 'storyteller'; } catch { return 'storyteller'; }
  });
  const [customVoices, setCustomVoices] = useState([]);
  const [speaking, setSpeaking] = useState(false);
  const [speakError, setSpeakError] = useState('');
  const [activeAudio, setActiveAudio] = useState(null);
  const [narrateIdx, setNarrateIdx] = useState(null);
  const [recap, setRecap] = useState(null);
  const [recapLoading, setRecapLoading] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [askInput, setAskInput] = useState('');
  const [askResult, setAskResult] = useState(null);
  const [askLoading, setAskLoading] = useState(false);
  const [askRecording, setAskRecording] = useState(false);
  const [askError, setAskError] = useState('');
  const askRecorderRef = useRef(null);
  const [helper, setHelper] = useState(null);
  const [trackedIndex, setTrackedIndex] = useState(null);
  const [trackedWord, setTrackedWord] = useState(null);
  const audioCacheRef = useRef(new Map());
  const wordAlignCacheRef = useRef(new Map());
  const wordAlignFlightRef = useRef(new Set());
  const inFlightRef = useRef(new Map());
  const prefetchTimerRef = useRef(null);
  const speakTicketRef = useRef(0);
  const helperTicketRef = useRef(0);
  const translitTicketRef = useRef(0);
  const lineTrackingEnabled = state.prefs.lineTracking !== false;

  const cleanForTranslate = raw => String(raw || '').replace(/\.{4,}/g, ', ').replace(/\.{3}/g, '…').replace(/[ \t]{2,}/g, ' ').trim();
  const cleanForSpeechInput = cleanForTranslate;
  const isCustomVoice = id => typeof id === 'string' && id.startsWith('svc-');
  const trimForClone = text => {
    const clean = String(text || '').trim();
    if (clean.length <= 980) return clean;
    const cut = clean.slice(0, 980).search(/[.!?।]\s+\S*$/u);
    if (cut > 400) return clean.slice(0, cut + 1).trim();
    const space = clean.slice(0, 980).search(/\s+\S*$/u);
    return clean.slice(0, space > 400 ? space : 980).trim();
  };

  useEffect(() => {
    let active = true;
    loadBookTranslationCache(book.id).then(cached => {
      if (!active) return;
      if (Object.keys(cached.translations).length) {
        setTranslations(prev => ({...cached.translations, ...prev}));
      }
      if (Object.keys(cached.transliterations).length) {
        setTransliterations(prev => ({...cached.transliterations, ...prev}));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [book.id]);

  useEffect(() => {
    if (!aiEnabled) return;
    let active = true;
    fetch('/api/voices/list', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
      body: '{}',
      signal: AbortSignal.timeout(9000)
    }).then(res => res.ok ? res.json() : null).then(data => {
      if (!active || !Array.isArray(data?.voices)) return;
      setCustomVoices(data.voices);
    }).catch(() => {});
    return () => { active = false; };
  }, [aiEnabled]);

  function schedulePrefetchNext(nextLang, nextSpeaker, withAudio = false) {
    clearTimeout(prefetchTimerRef.current);
    const pages = [page + 1, ...(withAudio ? [] : [page + 2])].filter(p => p < book.scenes.length);
    if (!pages.length) return;
    prefetchTimerRef.current = setTimeout(() => {
      for (const nextPage of pages) {
        const trKey = `${book.id}:${nextPage}:${nextLang}`;
        const audKey = `${book.id}:${nextPage}:${nextLang}:${nextSpeaker}`;
        const nextText = cleanForTranslate(book.scenes[nextPage].join('\n\n'));
        if (!nextText) continue;
          if (withAudio && nextPage === page + 1 && !audioCacheRef.current.has(audKey) && !inFlightRef.current.has(audKey)) {
          const preset = narrationPreset(narrationStyle);
          const promise = (async () => {
            const endpoint = nextLang !== 'en-IN' && !translations[trKey] ? '/api/translate-and-speak' : '/api/speak';
            const body = endpoint === '/api/translate-and-speak'
              ? {text: nextText.slice(0, 2000), target: nextLang, speaker: nextSpeaker, pace: preset.pace, temperature: preset.temperature}
              : {text: (translations[trKey]?.join('\n\n') || nextText).slice(0, 2500), language: nextLang, speaker: nextSpeaker, pace: preset.pace, temperature: preset.temperature};
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(25000)
            });
            if (!res.ok) return null;
            const data = await res.json().catch(() => ({}));
            if (data.translatedText) {
              const fromArr = Array.isArray(data.paragraphs) ? data.paragraphs.map(p => String(p || '').trim()).filter(Boolean) : [];
              const parts = fromArr.length ? fromArr : String(data.translatedText).split(/\n{2,}/).filter(Boolean);
              if (parts.length) {
                setTranslations(prev => prev[trKey] ? prev : ({...prev, [trKey]: parts}));
                putTranslationCache('tr', book.id, trKey, parts);
              }
            }
            if (typeof data.audio === 'string' && data.audio) audioCacheRef.current.set(audKey, data.audio);
            return data;
          })().catch(() => null).finally(() => inFlightRef.current.delete(audKey));
          inFlightRef.current.set(audKey, promise);
        } else if (!withAudio && nextLang !== 'en-IN' && !translations[trKey] && !inFlightRef.current.has(trKey)) {
          const promise = (async () => {
            const res = await fetch('/api/translate', {
              method: 'POST',
              headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
              body: JSON.stringify({text: nextText.slice(0, 2000), target: nextLang}),
              signal: AbortSignal.timeout(22000)
            });
            if (!res.ok) return null;
            const data = await res.json().catch(() => ({}));
            if (data.translatedText) {
              const fromArr = Array.isArray(data.paragraphs) ? data.paragraphs.map(p => String(p || '').trim()).filter(Boolean) : [];
              const parts = fromArr.length ? fromArr : String(data.translatedText).split(/\n{2,}/).filter(Boolean);
              if (parts.length) {
                setTranslations(prev => prev[trKey] ? prev : ({...prev, [trKey]: parts}));
                putTranslationCache('tr', book.id, trKey, parts);
                return parts;
              }
            }
            return null;
          })().catch(() => null).finally(() => inFlightRef.current.delete(trKey));
          inFlightRef.current.set(trKey, promise);
        }
      }
    }, 250);
  }

  const transKey = `${book.id}:${page}:${targetLang}`;
  const translatedParagraphs = showTranslated ? translations[transKey] : null;
  const activeLang = translatedParagraphs ? targetLang : bookLang;
  const activeNativeText = translatedParagraphs ? translatedParagraphs.join('\n\n') : book.scenes[page].join('\n\n');
  const romanKey = `${book.id}:${page}:${activeLang}:Latn`;
  const romanParagraphs = showRoman && activeLang !== 'en-IN' ? transliterations[romanKey] : null;
  const canRomanize = activeLang !== 'en-IN';
  const spokenLang = activeLang;
  const spokenText = activeNativeText;
  const displayParagraphs = romanParagraphs || translatedParagraphs || book.scenes[page];
  const sentenceIndexData = React.useMemo(() => splitSceneSentences(displayParagraphs), [book.id, page, showTranslated, showRoman, targetLang, translations, transliterations]);
  const paragraphWordsData = React.useMemo(() => displayParagraphs.map(p => splitParagraphWords(p)), [book.id, page, showTranslated, showRoman, targetLang, translations, transliterations]);
  const activeSentence = lineTrackingEnabled && trackedIndex !== null ? sentenceIndexData.items[trackedIndex] || null : null;

  useEffect(() => {
    setDetectedLang(book.language || '');
    if (!aiEnabled || book.language || !book.scenes?.length) return;
    const sample = book.scenes.slice(0, 2).flat().join(' ').slice(0, 700).trim();
    if (sample.length < 16) return;
    let active = true;
    fetch('/api/detect-language', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
      body: JSON.stringify({text: sample}),
      signal: AbortSignal.timeout(9000)
    }).then(res => res.ok ? res.json() : null).then(data => {
      if (!active || !data?.languageCode) return;
      setDetectedLang(data.languageCode);
      if (data.languageCode !== 'en-IN') setTargetLang(curr => curr === data.languageCode ? 'en-IN' : curr);
    }).catch(() => {});
    return () => { active = false; };
  }, [book.id, aiEnabled]);

  function showNativeScript() {
    translitTicketRef.current++;
    setTransliterating(false);
    setTranslateError('');
    setTrackedIndex(null);
    setShowRoman(false);
  }

  async function showRomanScript() {
    if (!canRomanize) return;
    if (transliterations[romanKey]) {
      translitTicketRef.current++;
      setTransliterating(false);
      setTranslateError('');
      setTrackedIndex(null);
      setShowRoman(true);
      return;
    }
    const reqKey = romanKey;
    const reqLang = activeLang;
    const reqText = cleanForTranslate(activeNativeText);
    if (!reqText) {
      setTranslateError('No text available to transliterate.');
      return;
    }
    const ticket = ++translitTicketRef.current;
    setTranslateError('');
    setTransliterating(true);
    try {
      const response = await fetch('/api/transliterate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({
          text: reqText.slice(0, 4000),
          source: reqLang,
          target: 'en-IN'
        }),
        signal: AbortSignal.timeout(22000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Could not transliterate this scene.');
      const fromArray = Array.isArray(data.paragraphs) ? data.paragraphs.map(p => String(p || '').trim()).filter(Boolean) : [];
      const parts = fromArray.length
        ? fromArray
        : String(data.transliteratedText || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
      if (!parts.length) throw Error('No transliterated text returned for this scene.');
      setTransliterations(prev => ({...prev, [reqKey]: parts}));
      putTranslationCache('tl', book.id, reqKey, parts);
      if (translitTicketRef.current === ticket) {
        setTrackedIndex(null);
        setShowRoman(true);
      }
    } catch (err) {
      if (translitTicketRef.current === ticket) {
        setTranslateError(err.message || 'Transliteration failed.');
      }
    } finally {
      if (translitTicketRef.current === ticket) setTransliterating(false);
    }
  }

  function stopSceneAudio() {
    speakTicketRef.current++;
    setSpeaking(false);
    setActiveAudio(null);
    setNarrateIdx(null);
    setSpeakError('');
    setTrackedIndex(null);
    setTrackedWord(null);
  }

  function ensureWordAlignment(audioUrl, lang, cacheKey, paraText) {
    if (!aiEnabled || !audioUrl || !cacheKey || showRoman) return;
    if (wordAlignCacheRef.current.has(cacheKey) || wordAlignFlightRef.current.has(cacheKey)) return;
    if (String(paraText || '').trim().split(/\s+/u).length < 2) return;
    const blob = decodeAudioDataUrl(audioUrl);
    if (!blob) return;
    wordAlignFlightRef.current.add(cacheKey);
    fetch('/api/align-words', {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || 'audio/mpeg',
        'X-BM-Request': '1',
        'X-BM-Language': lang || 'unknown'
      },
      body: blob,
      signal: AbortSignal.timeout(22000)
    }).then(res => res.ok ? res.json() : null).then(data => {
      if (Array.isArray(data?.words) && data.words.length) {
        wordAlignCacheRef.current.set(cacheKey, data.words);
      }
    }).catch(() => {}).finally(() => {
      wordAlignFlightRef.current.delete(cacheKey);
    });
  }

  function paragraphAudioKey(idx, lang, spk, styleId) {
    return `${book.id}:${page}:p${idx}:${lang}:${spk}:${styleId}`;
  }

  async function fetchParagraphAudio(text, lang, spk, styleId, cacheKey) {
    if(book.id===sampleBook.id && lang==='en-IN' && spk==='simran' && styleId==='storyteller'){
      const index=sampleBook.scenes[page]?.indexOf(text) ?? -1;
      if(index>=0){
        const filename='window-'+page+'-'+index+'.mp3';
        const embedded=document.getElementById(filename);
        return embedded ? 'data:audio/mpeg;base64,'+embedded.textContent : '/books/narration/'+filename;
      }
    }
    const replayKey = JSON.stringify([book.id, text, lang, spk, styleId]);
    const cached = recentNarration.get(replayKey) || audioCacheRef.current.get(cacheKey);
    if (cached) return cached;
    const inflight = inFlightRef.current.get(cacheKey);
    if (inflight) return inflight;
    const preset = narrationPreset(styleId, text);
    const custom = isCustomVoice(spk);
    const promise = (async () => {
      const response = await fetch(custom ? '/api/voices/clone' : '/api/speak', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify(custom
          ? {text: trimForClone(text), voiceId: spk, language: lang}
          : {text: text.slice(0, 2500), language: lang, speaker: spk, pace: preset.pace, temperature: preset.temperature}),
        signal: AbortSignal.timeout(26000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Could not generate audio for this paragraph.');
      if (typeof data.audio !== 'string' || !data.audio) throw Error('No audio returned for this paragraph.');
      rememberNarration(replayKey, data.audio);
      audioCacheRef.current.set(cacheKey, data.audio);
      return data.audio;
    })().finally(() => inFlightRef.current.delete(cacheKey));
    inFlightRef.current.set(cacheKey, promise);
    return promise;
  }

  function prefetchParagraphs(fromIdx, list, lang, spk, styleId) {
    for (const offset of [1, 2]) {
      const idx = fromIdx + offset;
      if (idx >= list.length) break;
      const para = cleanForSpeechInput(list[idx]);
      if (!para) continue;
      const key = paragraphAudioKey(idx, lang, spk, styleId);
      if (!audioCacheRef.current.has(key) && !inFlightRef.current.has(key)) {
        fetchParagraphAudio(para, lang, spk, styleId, key).catch(() => {});
      }
    }
  }

  async function playParagraph(idx, {
    nextSpeaker = speaker,
    nextStyle = narrationStyle,
    nextLang = spokenLang,
    paragraphs = (translatedParagraphs || book.scenes[page])
  } = {}) {
    if (!paragraphs?.length || idx < 0 || idx >= paragraphs.length) {
      stopSceneAudio();
      return;
    }
    const paraText = cleanForSpeechInput(paragraphs[idx]);
    if (!paraText) {
      if (idx + 1 < paragraphs.length) playParagraph(idx + 1, {nextSpeaker, nextStyle, nextLang, paragraphs});
      else stopSceneAudio();
      return;
    }
    const key = paragraphAudioKey(idx, nextLang, nextSpeaker, nextStyle);
    setSpeakError('');
    const cached = audioCacheRef.current.get(key);
    if (cached) {
      setNarrateIdx(idx);
      setActiveAudio({url: cached, key, lang: nextLang, speaker: nextSpeaker, style: nextStyle, index: idx, total: paragraphs.length, paragraphs});
      ensureWordAlignment(cached, nextLang, key, paraText);
      prefetchParagraphs(idx, paragraphs, nextLang, nextSpeaker, nextStyle);
      return;
    }
    const ticket = ++speakTicketRef.current;
    setSpeaking(true);
    setNarrateIdx(idx);
    try {
      const url = await fetchParagraphAudio(paraText, nextLang, nextSpeaker, nextStyle, key);
      if (speakTicketRef.current === ticket) {
        setActiveAudio({url, key, lang: nextLang, speaker: nextSpeaker, style: nextStyle, index: idx, total: paragraphs.length, paragraphs});
        ensureWordAlignment(url, nextLang, key, paraText);
        prefetchParagraphs(idx, paragraphs, nextLang, nextSpeaker, nextStyle);
      }
    } catch (err) {
      if (speakTicketRef.current === ticket) {
        setSpeakError(err.message || 'Audio playback failed.');
        setNarrateIdx(null);
      }
    } finally {
      if (speakTicketRef.current === ticket) setSpeaking(false);
    }
  }

  async function speakCurrentScene(nextSpeaker = speaker, nextLang = spokenLang, nextText = spokenText, nextStyle = narrationStyle) {
    const paragraphs = nextText.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    await playParagraph(0, {nextSpeaker, nextStyle, nextLang, paragraphs});
  }

  async function submitAskQuestion(questionText) {
    const q = String(questionText || askInput).trim();
    if (!q || askLoading) return;
    setAskError('');
    setAskLoading(true);
    try {
      const excerpt = book.scenes.slice(0, page + 1).flat().join('\n\n').slice(-5500).trim();
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({question: q.slice(0, 400), excerpt, language: activeLang, bookTitle: book.title}),
        signal: AbortSignal.timeout(22000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Could not answer that question.');
      setAskResult({question: q, answer: data.answer, lang: data.languageCode || activeLang, audio: null, audioLoading: false});
      setAskInput('');
    } catch (err) {
      setAskError(err.message || 'Could not answer that question.');
    } finally {
      setAskLoading(false);
    }
  }

  async function toggleAskVoice() {
    if (askRecording) {
      askRecorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setAskError('Voice dictation is unavailable in this browser. Type your question instead.');
      return;
    }
    setAskError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      const chunks = [];
      const rec = new MediaRecorder(stream);
      askRecorderRef.current = rec;
      const timer = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, 15000);
      rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
      rec.onstop = async () => {
        clearTimeout(timer);
        stream.getTracks().forEach(t => t.stop());
        askRecorderRef.current = null;
        setAskRecording(false);
        const type = (rec.mimeType || 'audio/webm').split(';')[0].toLowerCase();
        const blob = new Blob(chunks, {type});
        if (!blob.size) return;
        setAskLoading(true);
        try {
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: {'Content-Type': type, 'X-BM-Request': '1', 'X-BM-Mode': 'codemix'},
            body: blob,
            signal: AbortSignal.timeout(22000)
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw Error(data.error || 'Could not transcribe your question.');
          const spokenQ = String(data.transcript || '').trim();
          if (!spokenQ) throw Error('No clear speech detected. Try again or type your question.');
          setAskInput(spokenQ);
          setAskLoading(false);
          await submitAskQuestion(spokenQ);
        } catch (err) {
          setAskError(err.message || 'Voice dictation failed.');
          setAskLoading(false);
        }
      };
      rec.start();
      setAskRecording(true);
    } catch {
      setAskError('Allow microphone access to ask by voice, or type your question.');
    }
  }

  async function listenAskAnswer() {
    if (!askResult?.answer || askResult.audioLoading) return;
    setAskResult(curr => curr ? {...curr, audioLoading: true} : curr);
    try {
      const key = `ask:${book.id}:${page}:${askResult.lang}:${speaker}:${narrationStyle}:${askResult.question.slice(0, 60)}`;
      const url = await fetchParagraphAudio(askResult.answer, askResult.lang, speaker, narrationStyle, key);
      setAskResult(curr => curr ? {...curr, audio: url, audioLoading: false} : curr);
    } catch (err) {
      setAskError(err.message || 'Could not play answer audio.');
      setAskResult(curr => curr ? {...curr, audioLoading: false} : curr);
    }
  }

  async function openStoryRecap() {
    if (recapLoading || page < 1) return;
    setRecapLoading(true);
    setSpeakError('');
    try {
      const excerpt = book.scenes.slice(0, page + 1).flat().join('\n\n').slice(-5500).trim();
      const response = await fetch('/api/recap', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({text: excerpt, language: activeLang, bookTitle: book.title}),
        signal: AbortSignal.timeout(22000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Could not generate a recap.');
      setRecap({text: data.recap, lang: data.languageCode || activeLang, audio: null, audioLoading: false});
    } catch (err) {
      setSpeakError(err.message || 'Story recap failed.');
    } finally {
      setRecapLoading(false);
    }
  }

  async function listenRecap() {
    if (!recap?.text || recap.audioLoading) return;
    setRecap(curr => curr ? {...curr, audioLoading: true} : curr);
    try {
      const preset = narrationPreset(narrationStyle);
      const key = `recap:${book.id}:${page}:${recap.lang}:${speaker}:${narrationStyle}`;
      const url = await fetchParagraphAudio(recap.text, recap.lang, speaker, narrationStyle, key);
      setRecap(curr => curr ? {...curr, audio: url, audioLoading: false} : curr);
    } catch (err) {
      setSpeakError(err.message || 'Could not play recap.');
      setRecap(curr => curr ? {...curr, audioLoading: false} : curr);
    }
  }

  async function translateCurrentScene(nextLang = targetLang, {stopAudio = true} = {}) {
    const key = `${book.id}:${page}:${nextLang}`;
    setTranslateError('');
    if (nextLang !== activeLang) showNativeScript();
    if (stopAudio) stopSceneAudio();
    if (translations[key]) {
      setShowTranslated(true);
      schedulePrefetchNext(nextLang, speaker, false);
      return translations[key];
    }
    const existingFlight = inFlightRef.current.get(key);
    if (existingFlight) {
      setTranslating(true);
      try {
        const prefetched = await existingFlight;
        if (prefetched?.length) {
          setShowTranslated(true);
          schedulePrefetchNext(nextLang, speaker, false);
          return prefetched;
        }
      } finally {
        setTranslating(false);
      }
    }
    setTranslating(true);
    try {
      const joined = cleanForTranslate(book.scenes[page].join('\n\n'));
      const promise = (async () => {
        const response = await fetch('/api/translate', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
          body: JSON.stringify({text: joined.slice(0, 2000), target: nextLang}),
          signal: AbortSignal.timeout(22000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(data.error || 'Could not translate this scene.');
        const fromArr = Array.isArray(data.paragraphs) ? data.paragraphs.map(p => String(p || '').trim()).filter(Boolean) : [];
        const parts = fromArr.length ? fromArr : String(data.translatedText || '').split(/\n{2,}/).filter(Boolean);
        return parts.length ? parts : [data.translatedText];
      })();
      inFlightRef.current.set(key, promise);
      const result = await promise;
      setTranslations(prev => ({...prev, [key]: result}));
      putTranslationCache('tr', book.id, key, result);
      setShowTranslated(true);
      schedulePrefetchNext(nextLang, speaker, false);
      return result;
    } catch (err) {
      setTranslateError(err.message || 'Translation failed.');
      return null;
    } finally {
      inFlightRef.current.delete(key);
      setTranslating(false);
    }
  }

  async function listenInLanguage(nextLang = targetLang, nextSpeaker = speaker, startIdx = 0) {
    setSpeakError('');
    setTranslateError('');
    if (nextLang !== activeLang) showNativeScript();
    if(nextLang === bookLang){
      showNativeScript();
      setShowTranslated(false);
      await playParagraph(startIdx,{nextSpeaker,nextStyle:narrationStyle,nextLang,paragraphs:book.scenes[page]});
      return;
    }
    const trKey = `${book.id}:${page}:${nextLang}`;
    const existingTr = translations[trKey];
    const spoken = existingTr || await translateCurrentScene(nextLang, {stopAudio: false});
    if (!spoken?.length) return;
    setShowTranslated(true);
    await playParagraph(startIdx, {nextSpeaker, nextStyle: narrationStyle, nextLang, paragraphs: spoken});
  }

  async function runSelectionHelper(kind) {
    if (!selectionRef.current) return;
    const anchor = selectionRef.current;
    const lang = targetLang;
    const ticket = ++helperTicketRef.current;
    window.getSelection()?.removeAllRanges();
    setHasSelection(false);
    setHelper({
      kind,
      anchor,
      lang,
      loading: true,
      text: '',
      error: '',
      audio: null,
      audioLoading: false
    });
    try {
      const endpoint = kind === 'explain' ? '/api/explain' : '/api/translate';
      const payload = kind === 'explain'
        ? {text: anchor.line.slice(0, 1000), language: lang, bookTitle: book.title}
        : {text: anchor.line.slice(0, 2000), target: lang};
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(22000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || `Could not ${kind} this passage.`);
      const resultText = kind === 'explain' ? data.explanation : data.translatedText;
      if (helperTicketRef.current === ticket) {
        setHelper(prev => prev ? {...prev, loading: false, text: String(resultText || '').trim()} : null);
      }
    } catch (err) {
      if (helperTicketRef.current === ticket) {
        setHelper(prev => prev ? {...prev, loading: false, error: err.message || 'Request failed.'} : null);
      }
    }
  }

  async function listenSelectionHelper() {
    if (!helper?.text || helper.audioLoading) return;
    const ticket = helperTicketRef.current;
    const preset = narrationPreset(narrationStyle);
    const cacheKey = `helper:${helper.lang}:${speaker}:${narrationStyle}:${helper.text.slice(0, 120)}`;
    const cached = audioCacheRef.current.get(cacheKey);
    if (cached) {
      setHelper(prev => prev ? {...prev, audio: cached} : null);
      return;
    }
    setHelper(prev => prev ? {...prev, audioLoading: true, error: ''} : null);
    try {
      const response = await fetch('/api/speak', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({
          text: cleanForSpeechInput(helper.text).slice(0, 2500),
          language: helper.lang,
          speaker,
          pace: preset.pace,
          temperature: preset.temperature
        }),
        signal: AbortSignal.timeout(24000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Could not generate audio.');
      audioCacheRef.current.set(cacheKey, data.audio);
      if (helperTicketRef.current === ticket) {
        setHelper(prev => prev ? {...prev, audioLoading: false, audio: data.audio} : null);
      }
    } catch (err) {
      if (helperTicketRef.current === ticket) {
        setHelper(prev => prev ? {...prev, audioLoading: false, error: err.message || 'Audio failed.'} : null);
      }
    }
  }

  useEffect(() => {
    clearTimeout(prefetchTimerRef.current);
    helperTicketRef.current++;
    translitTicketRef.current++;
    setTransliterating(false);
    setShowTranslated(false);
    setShowRoman(false);
    setTranslateError('');
    setHelper(null);
    setRecap(null);
    setAskError('');
    if (askRecorderRef.current?.state === 'recording') askRecorderRef.current.stop();
    setTrackedIndex(null);
    stopSceneAudio();
    return () => clearTimeout(prefetchTimerRef.current);
  }, [book.id, page]);

  // Keep sentence and word narration highlights separate from the document's text structure.
  useEffect(() => {
    const highlights = globalThis.CSS?.highlights;
    highlights?.delete('bm-tracking');
    highlights?.delete('bm-word');
    if (!activeSentence || !prose.current) return;
    const passage = prose.current.querySelector(`[data-passage="${activeSentence.paragraph}"]`);
    if (!passage) return;
    let target = passage;
    if (highlights && globalThis.Highlight) {
      const sentRange = createTextRange(passage, activeSentence.start, activeSentence.end);
      if (sentRange) {
        highlights.set('bm-tracking', new Highlight(sentRange));
        const rect = sentRange.getBoundingClientRect();
        // Scroll only when the sentence has actually left the reading viewport.
        if (rect.top < 90 || rect.bottom > innerHeight - 50) {
          window.scrollBy({top: rect.top < 90 ? rect.top - 100 : rect.bottom - innerHeight + 60,
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
        }
      }
      if (trackedWord && trackedWord.paragraph === activeSentence.paragraph) {
        const wordRange = createTextRange(passage, trackedWord.start, trackedWord.end);
        if (wordRange) highlights.set('bm-word', new Highlight(wordRange));
      }
      return () => {
        highlights.delete('bm-tracking');
        highlights.delete('bm-word');
      };
    } else {
      target = passage.querySelector('.bm-active-line') || passage;
      const rect = target.getBoundingClientRect();
      if (rect.top >= 90 && rect.bottom <= innerHeight - 50) return;
    }
    target.scrollIntoView({block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    return () => {
      highlights?.delete('bm-tracking');
      highlights?.delete('bm-word');
    };
  }, [activeSentence, trackedWord, showTranslated, showRoman, targetLang]);

  // Optional keyboard line tracker: ArrowDown / ArrowUp steps sentence-by-sentence when enabled.
  useEffect(() => {
    if (!lineTrackingEnabled) return;
    function onKeyDown(event) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (document.querySelector('dialog[open]') || document.querySelector('[role="listbox"]')) return;
      const t = event.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"]')) return;
      const count = sentenceIndexData.items.length;
      if (!count) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setTrackedIndex(curr => curr === null ? 0 : Math.min(count - 1, curr + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setTrackedIndex(curr => curr === null ? count - 1 : Math.max(0, curr - 1));
      } else if (event.key === 'Escape' && trackedIndex !== null) {
        event.preventDefault();
        event.stopPropagation();
        setTrackedIndex(null);
      }
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [lineTrackingEnabled, sentenceIndexData.items.length, trackedIndex]);

  useEffect(() => {
    function update() {
      if (translatedParagraphs || romanParagraphs) {
        selectionRef.current = null;
        setHasSelection(false);
        return;
      }
      selectionRef.current = selectedPassage(prose.current, book, page);
      setHasSelection(Boolean(selectionRef.current));
    }
    document.addEventListener('selectionchange', update);
    update();
    return () => document.removeEventListener('selectionchange', update);
  }, [book, page, translatedParagraphs, romanParagraphs]);

  const entries = state.notes.map((note, index) => ({note, index}));
  const hits = entries.filter(({note}) => note.box === 'open' && note.foundIn === book.id && note.foundOn === page);
  const pinned = entries.filter(({note}) => note.box !== 'waiting' && note.anchor?.book === book.id && note.anchor.page === page);
  const sceneStyles = book.styles?.[page] || [];
  const margin = state.prefs.margin || 'medium';
  const eyebrow = page === 0
    ? `${book.author || book.sourceFormat || 'Opening'} · Scene 1 of ${book.scenes.length}`
    : `${book.title} · Scene ${page + 1} of ${book.scenes.length}`;
  const totalScenes = book.scenes.length;
  const pctRead = Math.round(((page + 1) / totalScenes) * 100);
  const totalWords = book.words || countWords(book.scenes);
  const remainingWords = Math.max(0, Math.round(totalWords * ((totalScenes - page - 1) / totalScenes)));
  const remainingMins = Math.max(0, Math.round(remainingWords / 220));
  const etaLabel = page >= totalScenes - 1
    ? 'Final scene'
    : remainingMins >= 60
      ? `~${Math.floor(remainingMins / 60)}h ${remainingMins % 60 ? `${remainingMins % 60}m ` : ''}left`
      : remainingMins > 0
        ? `~${remainingMins} min left`
        : '<1 min left';

  const activeChapterPage = React.useMemo(() => {
    let current = -1;
    for (const ch of chapters) {
      if (ch.page <= page) current = ch.page;
      else break;
    }
    return current;
  }, [chapters, page]);

  return <>
    {!focusMode && <header>
      <div className="bar readbar">
        <Button action="shelf" icon="left" className="textbtn" title="Back to bookshelf (Esc)">Bookshelf</Button>
        <span className="current">{book.title}</span>
        <div className="row">
          {chapters.length > 0 && (
            <button type="button" className={`icon ${tocOpen ? 'is-active' : ''}`} aria-label="Table of contents"
              aria-expanded={tocOpen} title="Chapters (C)" onClick={() => setTocOpen(prev => !prev)}>
              <Icon name="list" size={19}/>
            </button>
          )}
          <button type="button" className="icon" aria-label="Focus reading mode"
            title="Focus mode (F)" onClick={() => { setTocOpen(false); setFocusMode(true); }}>
            <Icon name="expand" size={18}/>
          </button>
          <PulseHeart
            liked={Boolean(state.reading[book.id]?.favorite)}
            showCount={false}
            size={18}
            corner={10}
            likedColor="var(--green)"
            idleColor="var(--muted)"
            pillColor="transparent"
            textColor="var(--ink)"
            label={state.reading[book.id]?.favorite ? 'Remove from favorites' : 'Favorite book'}
            className="readbar-fav"
            onChange={next => onToggleFavorite?.(book.id, next)}
          />
          <Button action="share" value={book.id} icon="upload" className="icon" label="Share book"/>
          <Button action="theme" icon={state.prefs.night ? 'sun' : 'moon'} className="icon" label={state.prefs.night ? 'Light mode' : 'Dark mode'}/>
          <Button action="type" className="icon" label="Reading settings">Aa</Button>
          <Button action="compose" icon="mic" className="icon" label="Leave a note"/>
        </div>
      </div>
      <div className="meter" aria-hidden="true"><div style={{width: `${(page + 1) / totalScenes * 100}%`}}/></div>
    </header>}
    {focusMode && (
      <button type="button" className="focus-exit-pill" onClick={() => setFocusMode(false)} title="Exit focus mode (F or Esc)">
        Exit focus <kbd className="kbd">F</kbd>
      </button>
    )}
    {tocOpen && (
      <div className="toc-backdrop" onClick={() => setTocOpen(false)}>
        <aside className="toc-drawer" role="dialog" aria-label="Chapters" onClick={event => event.stopPropagation()}>
          <div className="toc-head">
            <div>
              <strong>Chapters</strong>
              <small>{chapters.length} detected · Scene {page + 1} of {totalScenes}</small>
            </div>
            <button type="button" className="icon" aria-label="Close chapters" onClick={() => setTocOpen(false)}>
              <Icon name="close" size={18}/>
            </button>
          </div>
          <ul className="toc-list">
            {chapters.map((chapter, idx) => {
              const active = chapter.page === activeChapterPage;
              return <li key={`${chapter.page}-${idx}`}>
                <button type="button" className={`toc-item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'location' : undefined}
                  onClick={() => { setTocOpen(false); onJump?.(chapter.page); }}>
                  <span className="toc-item-title">{chapter.label}</span>
                  <span className="toc-item-page">{chapter.page + 1}</span>
                </button>
              </li>;
            })}
          </ul>
        </aside>
      </div>
    )}
    <main className={`paper margin-${margin} ${focusMode ? 'is-focus' : ''} ${activeAudio ? 'has-audio' : ''}`}>
        {!focusMode && <>
        <div className="scene-meta-row">
          <div className="over">{eyebrow}</div>
          <span className="scene-progress-meta">{pctRead}% · {etaLabel}</span>
        </div>
        <h1>{page === 0 ? book.title : book.location || `Scene ${page + 1}`}</h1>
        {aiEnabled && <>
          <div className="reader-toolbar-wrap">
            <div className="reader-translate-bar" aria-label="Scene translation and voice">
              <div className="reader-translate-select">
                <Select
                  label="Translate scene to"
                  value={targetLang}
                  disabled={translating || speaking}
                  onChange={lang => {
                    showNativeScript();
                    setTargetLang(lang);
                    setListenLanguage(lang);
                    if (activeAudio) {
                      stopSceneAudio();
                      listenInLanguage(lang, speaker);
                    } else if (showTranslated) {
                      translateCurrentScene(lang);
                    }
                  }}
                  options={SARVAM_LANGUAGES.map(l => ({value: l.code, label: l.label}))}
                />
              </div>
              <span className="reader-toolbar-divider" aria-hidden="true"/>
              {translatedParagraphs ? (
                <button type="button" className="reader-tool-btn is-active" onClick={() => { stopSceneAudio(); showNativeScript(); setShowTranslated(false); }}>
                  Show original
                </button>
              ) : (
                <button type="button" className="reader-tool-btn" disabled={translating} onClick={() => translateCurrentScene(targetLang)}>
                  {translating ? 'Translating…' : 'Translate'}
                </button>
              )}
              {canRomanize && (
                <div className="reader-script-toggle" role="group" aria-label="Reading script">
                  <button
                    type="button"
                    className={`reader-script-btn ${!showRoman ? 'is-active' : ''}`}
                    aria-pressed={!showRoman}
                    disabled={translating}
                    onClick={showNativeScript}
                  >
                    Native
                  </button>
                  <button
                    type="button"
                    className={`reader-script-btn ${showRoman ? 'is-active' : ''}`}
                    aria-pressed={showRoman}
                    disabled={transliterating || translating}
                    onClick={() => { if (!showRoman) showRomanScript(); }}
                    title="Show phonetic Roman script"
                  >
                    {transliterating ? 'Converting…' : 'Roman'}
                  </button>
                </div>
              )}
              <button
                type="button"
                title={`Listen in ${translatedParagraphs ? activeLang : listenLanguage || bookLang}`}
                className={`reader-tool-btn reader-tool-listen ${activeAudio ? 'is-active' : ''}`}
                disabled={speaking || translating}
                onClick={() => activeAudio ? stopSceneAudio() : listenInLanguage(translatedParagraphs ? activeLang : listenLanguage || bookLang, speaker, 0)}
              >
                <Icon name={activeAudio ? 'stop' : 'sound'} size={15}/>
                <span>{translating && !showTranslated ? 'Translating…' : speaking ? 'Loading…' : activeAudio ? 'Stop' : 'Listen'}</span>
              </button>
              <button
                type="button"
                className={`reader-tool-btn ${recap ? 'is-active' : ''}`}
                disabled={page < 1 || recapLoading}
                onClick={() => recap ? setRecap(null) : openStoryRecap()}
                title={page < 1 ? 'Available from Scene 2' : 'Spoiler-free recap of scenes read so far'}
              >
                {recapLoading ? 'Recapping…' : 'Catch me up'}
              </button>
              <button
                type="button"
                className={`reader-tool-btn ${askOpen ? 'is-active' : ''}`}
                onClick={() => { setAskOpen(o => !o); setAskError(''); }}
                title="Ask a spoiler-free question by voice or text"
              >
                Ask
              </button>
            </div>
            {(translateError || speakError) && (
              <small className="error reader-toolbar-error" role="alert">{translateError || speakError}</small>
            )}
          </div>
          {askOpen && <div className="ask-card" role="region" aria-label="Ask the book">
            <div className="between">
              <span className="selection-helper-eyebrow">Spoiler-free · Scenes 1–{page + 1}</span>
              <button type="button" className="icon selection-helper-close" aria-label="Close Ask the book"
                onClick={() => { if (askRecorderRef.current?.state === 'recording') askRecorderRef.current.stop(); setAskOpen(false); }}>
                <Icon name="close" size={16}/>
              </button>
            </div>
            <form className="ask-form" onSubmit={e => { e.preventDefault(); submitAskQuestion(); }}>
              <input
                type="text"
                maxLength={400}
                placeholder="Ask about a character or line so far…"
                value={askInput}
                disabled={askLoading || askRecording}
                onChange={e => setAskInput(e.target.value)}
              />
              <button
                type="button"
                className={`outline ask-mic ${askRecording ? 'is-recording' : ''}`}
                disabled={askLoading}
                onClick={toggleAskVoice}
                aria-label={askRecording ? 'Stop dictating question' : 'Ask by voice'}
                title={askRecording ? 'Stop & send' : 'Dictate question'}
              >
                <Icon name={askRecording ? 'stop' : 'mic'} size={16}/>
              </button>
              <button type="submit" className="primary" disabled={askLoading || askRecording || !askInput.trim()}>
                {askLoading ? 'Thinking…' : 'Ask'}
              </button>
            </form>
            {askRecording && <small className="muted" role="status">Listening… tap Stop when finished speaking.</small>}
            {askError && <small className="error" role="alert">{askError}</small>}
            {askResult && <div className="ask-answer">
              <small className="ask-question">“{askResult.question}”</small>
              <p>{askResult.answer}</p>
              {askResult.audio
                ? <AudioPlayer src={askResult.audio} autoPlay label="Answer audio"/>
                : <button type="button" className="outline" disabled={askResult.audioLoading} onClick={listenAskAnswer}>
                  <Icon name="sound" size={14}/>{askResult.audioLoading ? 'Loading voice…' : 'Listen to answer'}
                </button>}
            </div>}
          </div>}
          {recap && <div className="recap-card" role="status" aria-label="Story recap">
            <div className="between">
              <span className="selection-helper-eyebrow">Story so far · Scenes 1–{page + 1}</span>
              <button type="button" className="icon selection-helper-close" aria-label="Close recap" onClick={() => setRecap(null)}>
                <Icon name="close" size={16}/>
              </button>
            </div>
            <p>{recap.text}</p>
            {recap.audio
              ? <AudioPlayer src={recap.audio} autoPlay label="Story recap audio"/>
              : <button type="button" className="outline" disabled={recap.audioLoading} onClick={listenRecap}>
                <Icon name="sound" size={14}/>{recap.audioLoading ? 'Loading voice…' : 'Listen to recap'}
              </button>}
          </div>}
        </>}
        </>}
        {!focusMode && page === 0 && !translatedParagraphs && !romanParagraphs && (
          <p className="passage-help">
            <Icon name="mark" size={14}/>
            <span>Select text to add a note, or bookmark a whole paragraph.</span>
          </p>
        )}
        {(translating || transliterating) && (
          <Skeleton lines={3} label={transliterating ? 'Converting script…' : 'Translating scene…'} className="reader-skeleton"/>
        )}
        <FadeContent resetKey={`${book.id}/${page}/${translatedParagraphs ? targetLang : bookLang}/${romanParagraphs ? 'roman' : 'native'}`} duration={210}>
        {romanParagraphs || translatedParagraphs ? (
          <div ref={prose} className={`prose translated-prose ${romanParagraphs ? 'roman-prose' : ''} ${(translating || transliterating) ? 'is-busy' : ''}`} style={{fontSize: `${[1.06, 1.24, 1.44, 1.68][state.prefs.size]}rem`}}>
            {(romanParagraphs || translatedParagraphs).map((text, i) => {
              const activeRange = activeSentence?.paragraph === i ? [activeSentence.start, activeSentence.end] : null;
              return <div key={i} className={`passage ${narrateIdx === i ? 'is-speaking' : ''}`}>
                <div className="passage-row">
                  <p><span data-passage={i}><StyledText text={text} pins={[]} activeRange={activeRange}/></span></p>
                  {aiEnabled && (
                    <div className="passage-controls">
                      <button type="button" className="pin passage-play" aria-label={`Listen from paragraph ${i + 1}`} title="Listen from here in selected language"
                        onClick={() => targetLang !== activeLang
                          ? listenInLanguage(targetLang, speaker, i)
                          : playParagraph(i, {nextSpeaker: speaker, nextStyle: narrationStyle, nextLang: activeLang, paragraphs: translatedParagraphs || book.scenes[page]})}>
                        <Icon name="play" size={14}/>
                      </button>
                    </div>
                  )}
                </div>
              </div>;
            })}
          </div>
        ) : (
          <div ref={prose} className={`prose ${(translating || transliterating) ? 'is-busy' : ''}`} style={{fontSize: `${[1.06, 1.24, 1.44, 1.68][state.prefs.size]}rem`}}>
            {book.scenes[page].map((text, i) => {
              const pins = pinned.filter(({note}) => (note.anchor.paragraph ?? book.scenes[page].indexOf(note.anchor.line)) === i);
              const activeRange = activeSentence?.paragraph === i ? [activeSentence.start, activeSentence.end] : null;
              return <div key={i} className={`passage ${narrateIdx === i ? 'is-speaking' : ''}`}>
                <div className="passage-row">
                  <ParagraphBlock text={text} style={sceneStyles[i]} pins={pins} index={i} activeRange={activeRange}/>
                  <div className="passage-controls">
                    {aiEnabled && (
                      <button type="button" className="pin passage-play" aria-label={`Listen from paragraph ${i + 1}`} title="Listen from here in selected language"
                        onClick={() => listenInLanguage(targetLang, speaker, i)}>
                        <Icon name="play" size={14}/>
                      </button>
                    )}
                    <Button action="pin" value={i} icon="mark" className="pin" label={`Leave a note at paragraph ${i + 1}`}/>
                  </div>
                </div>
                {pins.length > 0 && <div className="passage-notes">{pins.map(({note, index}) =>
                  <React.Fragment key={index}><Button action="view" value={index} className="link" icon={note.audio ? 'sound' : 'inbox'}>
                    {note.box === 'outgoing' ? 'Your' : `${note.from}’s`} {note.audio ? 'voice note' : 'text note'}
                  </Button>
                  {note.box === 'open' && <Button action="reply" value={index} icon="undo" className="link">Reply</Button>}
                  {entries.filter(entry => entry.note.replyTo === note.id).map(entry =>
                    <Button key={entry.index} action="view" value={entry.index} className="link" icon="inbox">
                      {entry.note.box === 'outgoing' ? 'Your reply' : 'Reply from ' + entry.note.from}
                    </Button>)}
                  </React.Fragment>)}</div>}
              </div>;
            })}
          </div>
        )}
        </FadeContent>
      {helper && <aside className="selection-helper" aria-label="Sarvam reading companion">
        <div className="between">
          <span className="selection-helper-eyebrow">
            {helper.kind === 'explain' ? 'Sarvam 105B · Explanation' : 'Mayura v1 · Translation'}
          </span>
          <button type="button" className="icon selection-helper-close" aria-label="Close helper"
            onClick={() => { helperTicketRef.current++; setHelper(null); }}>
            <Icon name="close" size={16}/>
          </button>
        </div>
        <blockquote className="selection-helper-quote">{helper.anchor.line}</blockquote>
        {helper.loading && <p className="selection-helper-status">Thinking…</p>}
        {helper.error && <p className="error" role="alert">{helper.error}</p>}
        {helper.text && <p className="selection-helper-text">{helper.text}</p>}
        {helper.audio && <AudioPlayer src={helper.audio} autoPlay label="Helper audio"/>}
        {helper.text && <div className="selection-helper-actions">
          {!helper.audio && <button type="button" className="outline" disabled={helper.audioLoading} onClick={listenSelectionHelper}>
            <Icon name="sound" size={15}/>
            {helper.audioLoading ? 'Loading…' : 'Listen'}
          </button>}
          <button type="button" className="primary" onClick={() => {
            const anchor = helper.anchor;
            setHelper(null);
            onSelection(anchor);
          }}>
            <Icon name="edit" size={15}/>
            Pin as note
          </button>
        </div>}
      </aside>}
      {hasSelection && <div className="selection-bar" role="toolbar" aria-label="Selection actions">
        {aiEnabled && <>
          <button type="button" className="selection-bar-btn"
            onPointerDown={event => event.preventDefault()}
            onClick={() => runSelectionHelper('explain')}>
            <Icon name="help" size={15}/>
            Explain
          </button>
          <button type="button" className="selection-bar-btn"
            onPointerDown={event => event.preventDefault()}
            onClick={() => runSelectionHelper('translate')}>
            <Icon name="book" size={15}/>
            Translate
          </button>
          <span className="selection-bar-divider" aria-hidden="true"/>
        </>}
        <Button className="primary selection-bar-note selection-note" icon="edit"
          onPointerDown={event => event.preventDefault()}
          onClick={() => {
            if (!selectionRef.current) return;
            const anchor = selectionRef.current;
            window.getSelection()?.removeAllRanges();
            setHelper(null);
            onSelection(anchor);
          }}>Add note</Button>
      </div>}
      {hits.filter(({note}) => !note.anchor).map(({note, index}) =>
        <Button key={index} action="view" value={index} icon="inbox" className="notice discovered">Open {note.from}’s note</Button>)}
      {!focusMode && <>
      <div className="scene-divider" aria-hidden="true"><span/><span/><span/></div>
      <div className="pager">
        {page > 0 ? <Button action="prev" icon="left" className="textbtn" aria-keyshortcuts="ArrowLeft">Previous <kbd className="kbd">←</kbd></Button> : <span className="pager-spacer"/>}
        {totalScenes > 2 && onJump && (
          jumpOpen ? (
            <form className="pager-jump-form" onSubmit={event => {
              event.preventDefault();
              const target = Math.max(1, Math.min(totalScenes, Math.floor(Number(jumpValue) || 1))) - 1;
              setJumpOpen(false);
              if (target !== page) onJump(target);
            }}>
              <input
                type="number"
                min={1}
                max={totalScenes}
                autoFocus
                aria-label="Jump to scene number"
                value={jumpValue}
                onChange={event => setJumpValue(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setJumpOpen(false); } }}
              />
              <button type="submit" className="pager-jump-go">Go</button>
            </form>
          ) : (
            <button type="button" className="pager-position" aria-label={`Scene ${page + 1} of ${totalScenes}. Click to jump`}
              title="Jump to scene"
              onClick={() => { setJumpValue(String(page + 1)); setJumpOpen(true); }}>
              {page + 1} / {totalScenes}
            </button>
          )
        )}
        <Button action="next" className="primary" aria-keyshortcuts="ArrowRight Enter">{page === book.scenes.length - 1 ? 'Finish story' : 'Finish scene'} <kbd className="kbd kbd-primary">→</kbd></Button>
      </div>
      <p className="footnote">
        <span className="autosave-inline">{propsStatusLabel(waiting.length)}</span>
        {' '}<span className="shortcut-hint">· Use <kbd className="kbd">←</kbd> <kbd className="kbd">→</kbd> scenes, <kbd className="kbd">C</kbd> chapters, <kbd className="kbd">F</kbd> focus</span>
      </p>
      </>}
      {activeAudio && !hasSelection && (
        <div className="floating-audio-dock" aria-label="Scene audio player">
          {audioMenuOpen && (
            <div className="floating-audio-popover">
              <div className="scene-audio-select">
                <Select
                  label="Narrator voice"
                  value={speaker}
                  disabled={speaking}
                  onChange={nextSpeaker => {
                    setSpeaker(nextSpeaker);
                    playParagraph(activeAudio.index ?? 0, {nextSpeaker, nextStyle: narrationStyle, nextLang: activeAudio.lang, paragraphs: activeAudio.paragraphs});
                  }}
                  options={[
                    ...SARVAM_VOICES.map(v => ({value: v.id, label: v.label})),
                    ...customVoices.map(v => ({value: v.id, label: `${v.name} (Custom)`}))
                  ]}
                />
              </div>
              {!isCustomVoice(speaker) && <div className="scene-audio-style">
                <Select
                  label="Narration style"
                  value={narrationStyle}
                  disabled={speaking}
                  onChange={nextStyle => {
                    setNarrationStyle(nextStyle);
                    try { localStorage.setItem('bm-narration-style', nextStyle); } catch {}
                    playParagraph(activeAudio.index ?? 0, {nextSpeaker: speaker, nextStyle, nextLang: activeAudio.lang, paragraphs: activeAudio.paragraphs});
                  }}
                  options={SARVAM_STYLES.map(s => ({value: s.id, label: s.label}))}
                />
              </div>}
            </div>
          )}
          <div className="floating-audio-pill">
            <AudioPlayer
              src={activeAudio.url}
              autoPlay
              hasPrev={activeAudio.index > 0}
              hasNext={activeAudio.index + 1 < activeAudio.total}
              onPrev={() => playParagraph(activeAudio.index - 1, {nextSpeaker: speaker, nextStyle: narrationStyle, nextLang: activeAudio.lang, paragraphs: activeAudio.paragraphs})}
              onNext={() => playParagraph(activeAudio.index + 1, {nextSpeaker: speaker, nextStyle: narrationStyle, nextLang: activeAudio.lang, paragraphs: activeAudio.paragraphs})}
              onEnded={() => {
                if (activeAudio.index + 1 < activeAudio.total) {
                  playParagraph(activeAudio.index + 1, {nextSpeaker: speaker, nextStyle: narrationStyle, nextLang: activeAudio.lang, paragraphs: activeAudio.paragraphs});
                } else {
                  setTrackedIndex(null);
                }
              }}
              onProgress={info => {
                if (!lineTrackingEnabled) return;
                if (!info) { setTrackedIndex(null); setTrackedWord(null); return; }
                if (info.duration > 0) {
                  const pIdx = activeAudio.index;
                  const padStart = Math.min(0.08, info.duration * 0.04);
                  const padEnd = Math.min(0.14, info.duration * 0.06);
                  const span = Math.max(0.05, info.duration - padStart - padEnd);
                  const ratio = Math.max(0, Math.min(1, (info.currentTime - padStart) / span));
                  const pWords = paragraphWordsData[pIdx];
                  const aligned = !showRoman && activeAudio.key ? wordAlignCacheRef.current.get(activeAudio.key) : null;
                  const nextWord = aligned
                    ? wordAtAlignedTime(pWords, aligned, info.currentTime)
                    : wordAtWeightedRatio(pWords, ratio);
                  if (nextWord) {
                    setTrackedWord(prev => (
                      prev && prev.paragraph === pIdx && prev.start === nextWord.start && prev.end === nextWord.end
                        ? prev
                        : {paragraph: pIdx, start: nextWord.start, end: nextWord.end}
                    ));
                    const sentIdx = sentenceIndexData.items.findIndex(s => s.paragraph === pIdx && nextWord.start >= s.start && nextWord.start <= s.end);
                    if (sentIdx >= 0) setTrackedIndex(prev => prev === sentIdx ? prev : sentIdx);
                  } else {
                    const next = sentenceAtParagraphProgress(sentenceIndexData.items, pIdx, ratio);
                    if (next !== null) setTrackedIndex(prev => prev === next ? prev : next);
                  }
                }
              }}
            />
            {activeAudio.total > 1 && (
              <span className="bm-audio-caption floating-audio-count">{activeAudio.index + 1}/{activeAudio.total}</span>
            )}
            <button type="button" className={`icon floating-audio-tune ${audioMenuOpen ? 'is-active' : ''}`}
              aria-label="Voice and style settings" aria-expanded={audioMenuOpen}
              title="Voice & style" onClick={() => setAudioMenuOpen(prev => !prev)}>
              <Icon name="sliders" size={16}/>
            </button>
            <button type="button" className="icon scene-audio-close" aria-label="Close audio player"
              onClick={() => { setAudioMenuOpen(false); stopSceneAudio(); }}>
              <Icon name="close" size={16}/>
            </button>
          </div>
        </div>
      )}
    </main>
  </>;
}

function propsStatusLabel(waitingCount) {
  return waitingCount ? 'Auto-saved · Sealed notes checked at each scene break.' : 'Auto-saved in this browser.';
}

export function ReadingPrefs({initialPrefs, onUpdate, onClose}) {
  const [prefs, setPrefs] = useState(initialPrefs);
  function update(patch) {
    const next = {...prefs, ...patch};
    setPrefs(next);
    onUpdate(next);
  }
  return <div className="prefs-panel">
    <label htmlFor="pref-size">Text size</label>
    <Select
      id="pref-size"
      label="Text size"
      value={prefs.size}
      onChange={size => update({size: Number(size)})}
      options={['Small', 'Regular', 'Large', 'Extra large'].map((label, i) => ({value: i, label}))}
    />
    <label>Page margins</label>
    <SegmentedControl
      label="Page margins"
      value={prefs.margin || 'medium'}
      onChange={margin => update({margin})}
      options={[['narrow', 'Narrow'], ['medium', 'Balanced'], ['wide', 'Wide']].map(([value, label]) => ({value, label}))}
    />
    <button type="button" className="outline full" onClick={() => update({lineTracking: prefs.lineTracking === false})}>
      <Icon name="sound"/>
      {prefs.lineTracking === false ? 'Enable line tracking' : 'Line tracking: On'}
    </button>
    <button type="button" className="outline full" onClick={() => update({night: !prefs.night})}>
      <Icon name={prefs.night ? 'sun' : 'moon'}/>
      {prefs.night ? 'Light page' : 'Dark page'}
    </button>
    <button type="button" className="primary full" onClick={onClose}>Done</button>
  </div>;
}

function App(props) {
  const waiting = props.state.notes.filter(note => note.box === 'waiting');
  const streak = computeReadingStats(props.state).streak;
  return <>
    {props.inMemory && <div className="alert">Temporary session only. Export your books and capsules before leaving.</div>}
    {props.screen === 'reader' ? <Reader key={props.book.id} {...props} waiting={waiting}/> : <>
      <Navbar screen={props.screen} waitingCount={waiting.length} cloudEnabled={props.cloudEnabled} account={props.account} streakDays={streak.current} night={Boolean(props.state.prefs.night)}/>
      {props.screen === 'shelf' ? <Shelf {...props} waiting={waiting}/> : <CapsuleList {...props}/>}
      <Footer aiEnabled={props.aiEnabled}/>
    </>}
  </>;
}

export function createReaderView(container) {
  const root = createRoot(container);
  return props => flushSync(() => root.render(<App {...props}/>));
}
