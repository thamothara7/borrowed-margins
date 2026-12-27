import React, {useEffect, useMemo, useRef, useState} from 'react';
import {paths} from '../../lib/icons.js';

function CmdIcon({name, size = 15}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

const cleanTitle = (title = '') => String(title).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || title;

/**
 * shadcn Command-style quick launcher & library search palette (Cmd+K / Ctrl+K).
 * Inspired by https://awesomeshadcn.dev/ — pure React, zero dependencies, full keyboard navigation.
 */
export function CommandPalette({books = [], reading = {}, screen, night = false, cloudEnabled, aiEnabled, onSelect, onClose}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus({preventScroll: true});
  }, []);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const bookItems = books.map(book => {
      const title = cleanTitle(book.title);
      const p = reading[book.id];
      const meta = p?.finished
        ? 'Completed'
        : p?.page
          ? `Scene ${p.page + 1} of ${book.scenes.length}`
          : (book.author || book.sourceFormat || 'Book');
      return {
        id: `book:${book.id}`,
        group: 'Books',
        label: title,
        meta,
        icon: 'book',
        keywords: `${title} ${book.author || ''}`.toLowerCase(),
        run: () => onSelect({type: 'read', id: book.id})
      };
    });

    const actions = [
      {id: 'act:add', group: 'Actions', label: 'Import book', meta: 'PDF, EPUB, DOCX, TXT, MD', icon: 'plus', keywords: 'import upload add book file', run: () => onSelect({type: 'action', name: 'add'})},
      {id: 'act:discover', group: 'Actions', label: 'Discover books', meta: 'Starter library & classics', icon: 'book', keywords: 'discover starter classics gutenberg sample alice pride sherlock window seat', run: () => onSelect({type: 'action', name: 'discover'})},
      {id: 'act:shelf', group: 'Navigation', label: 'Go to Bookshelf', meta: `${books.length} ${books.length === 1 ? 'book' : 'books'}`, icon: 'book', keywords: 'library home bookshelf', run: () => onSelect({type: 'action', name: 'shelf'})},
      {id: 'act:notes', group: 'Navigation', label: 'Open Capsules', meta: 'Sealed, discovered & created', icon: 'inbox', keywords: 'capsules notes inbox', run: () => onSelect({type: 'action', name: 'notes'})},
      {id: 'act:theme', group: 'Actions', label: night ? 'Switch to light mode' : 'Switch to dark mode', meta: 'Appearance', icon: night ? 'sun' : 'moon', keywords: 'dark light theme night mode appearance', run: () => onSelect({type: 'action', name: 'theme'})},
      {id: 'act:profile', group: 'Actions', label: 'Reader profile & streaks', meta: 'Goals, stats & bio', icon: 'flame', keywords: 'profile streak stats goal bio name', run: () => onSelect({type: 'action', name: 'profile'})},
      ...(screen === 'reader' ? [
        {id: 'act:type', group: 'Reader', label: 'Reading settings', meta: 'Text size, margins, dark page', icon: 'sliders', keywords: 'font size dark mode margins settings', run: () => onSelect({type: 'action', name: 'type'})}
      ] : []),
      ...(cloudEnabled ? [
        {id: 'act:cloud', group: 'Actions', label: 'Account & cloud backups', meta: 'Google Drive & Dropbox', icon: 'upload', keywords: 'cloud backup sign in google dropbox sync', run: () => onSelect({type: 'action', name: 'cloud'})}
      ] : []),
      {id: 'act:sarvam', group: 'Help', label: 'Sarvam AI tools', meta: aiEnabled ? 'Active · 4 models' : 'Status', icon: 'sound', keywords: 'sarvam ai saaras mayura bulbul voice translate', run: () => onSelect({type: 'action', name: 'sarvam'})},
      {id: 'act:walkthrough', group: 'Help', label: 'Open walkthrough', meta: '4-step guide', icon: 'help', keywords: 'walkthrough tour help guide', run: () => onSelect({type: 'action', name: 'walkthrough'})},
      {id: 'act:privacy', group: 'Help', label: 'Storage & privacy', meta: 'Local-first details', icon: 'lock', keywords: 'privacy storage data reset', run: () => onSelect({type: 'action', name: 'privacy'})}
    ];

    const all = [...bookItems, ...actions];
    if (!q) return all;
    return all.filter(item => item.label.toLowerCase().includes(q) || item.keywords.includes(q) || item.meta.toLowerCase().includes(q));
  }, [books, reading, screen, night, cloudEnabled, aiEnabled, query, onSelect]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function handleKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(i => (i + 1) % Math.max(1, items.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(i => (i - 1 + Math.max(1, items.length)) % Math.max(1, items.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const target = items[activeIndex];
      if (target) target.run();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose?.();
    }
  }

  let lastGroup = '';
  return <div className="ui-command" onKeyDown={handleKeyDown}>
    <div className="ui-command-input-wrap">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
      </svg>
      <input
        ref={inputRef}
        type="search"
        className="ui-command-input"
        placeholder="Search books, actions, or settings…"
        value={query}
        onChange={e => setQuery(e.target.value)}
        aria-label="Search commands and books"
        role="combobox"
        aria-expanded="true"
        aria-controls="cmd-listbox"
      />
      <kbd className="kbd">Esc</kbd>
    </div>

    <div id="cmd-listbox" className="ui-command-list" role="listbox" aria-label="Results">
      {items.length ? items.map((item, idx) => {
        const showGroup = item.group !== lastGroup;
        lastGroup = item.group;
        return <React.Fragment key={item.id}>
          {showGroup && <div className="ui-command-group">{item.group}</div>}
          <button
            type="button"
            role="option"
            aria-selected={idx === activeIndex}
            className={`ui-command-item ${idx === activeIndex ? 'is-active' : ''}`}
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => item.run()}
          >
            <span className="ui-command-icon"><CmdIcon name={item.icon}/></span>
            <span className="ui-command-label">{item.label}</span>
            <span className="ui-command-meta">{item.meta}</span>
          </button>
        </React.Fragment>;
      }) : <p className="ui-command-empty">No matching books or actions.</p>}
    </div>

    <div className="ui-command-foot">
      <span><kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> to navigate</span>
      <span><kbd className="kbd">Enter</kbd> to open</span>
    </div>
  </div>;
}
