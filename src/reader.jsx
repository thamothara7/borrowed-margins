import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {due} from '../dist/core.js';
import {paths} from './icons.js';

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

function Brand() {
  return <Button action="shelf" className="brand">
    <svg aria-hidden="true" width="35" height="36" viewBox="0 0 36 36" fill="none">
      <path d="M2 5Q10 4 17 9V32Q11 27 2 27ZM34 5Q26 4 19 9V32Q25 27 34 27Z" fill="#bd4b29"/>
      <path d="M6.5 14v5m4-8v11m4-6v4m8-4v4m4-9v11m4-8v5" stroke="#fff6da" strokeWidth="1.8" strokeLinecap="round"/>
    </svg>
    Borrowed Margins
  </Button>;
}

function Header({screen, waiting}) {
  return <header><div className="bar">
    <Brand/>
    <nav aria-label="Main navigation">
      <Button action="shelf" icon="book" className={`navbtn ${screen === 'shelf' ? 'active' : ''}`}>Bookshelf</Button>
      <Button action="notes" icon="inbox" className={`navbtn ${screen === 'notes' ? 'active' : ''}`}>
        Capsules {waiting.length > 0 && <span className="count">{waiting.length}</span>}
      </Button>
    </nav>
    <div className="row tools">
      <Button action="help" icon="help" label="How it works" className="icon"/>
      <Button action="compose" icon="mic" className="primary">Leave a note</Button>
    </div>
  </div></header>;
}

function Stamp({locked = true}) {
  return <span className="stamp" aria-hidden="true">
    <Icon name="inbox" size={24}/><i><Icon name={locked ? 'lock' : 'check'} size={13}/></i>
  </span>;
}

const coverTitles = [['One More','Tea'], ['Thursday','Class'], ['The Last','Frame']];

function BookCard({book, progress = {}}) {
  const cover = coverTitles[book.cover];
  const percent = progress.finished ? 100 : Math.floor((progress.page || 0) * 100 / book.scenes.length);
  const words = book.scenes.reduce((total, scene) =>
    total + scene.reduce((count, text) => count + text.split(/\s+/u).length, 0), 0);
  return <article className="card">
    <Button action="read" value={book.id} label={`Read ${book.title}`} className="pick">
      <span className={`cover c${book.cover ?? 3}`} aria-hidden="true">
        <span className="print">{cover ? <>{cover[0]}<br/><em>{cover[1]}</em></> : book.title}</span>
      </span>
    </Button>
    <div className="desc">
      <div className="between">
        <span className="meta">{book.author || book.genre} <span className="sep">·</span> {Math.max(1, Math.ceil(words / 160))} min read</span>
        <Button action="options" value={book.id} icon="more" label={`Story options for ${book.title}`} className="tiny"/>
      </div>
      <Button action="read" value={book.id} className="titlelink">{book.title}</Button>
      <p>{book.intro}</p>
      <div className="bookfoot">
        {progress.finished
          ? <Button action="review" value={book.id} icon="undo" className="link">{due(progress, Date.now()) ? 'Recall today' : 'Recall story'}</Button>
          : <Button action="read" value={book.id} icon="book" className="link">{progress.page ? 'Continue reading' : 'Start reading'}</Button>}
        {percent > 0 && <span className="pct">{percent}%</span>}
      </div>
      <Button action="share" value={book.id} icon="upload" className="textbtn">Share book</Button>
    </div>
  </article>;
}

function Shelf({books, state, waiting}) {
  const first = waiting[0];
  return <main className="shell">
    <div className="page-head">
      <h1>Your <em>bookshelf</em></h1>
      <div className="row actions">
        <Button action="import" icon="download">Import capsule</Button>
        <Button action="add" icon="plus" className="primary">Import book</Button>
      </div>
    </div>
    <section className="notice">
      <Stamp/>
      <div>
        <div>{waiting.length > 1 ? <><b>{waiting.length} notes</b> are waiting for you to discover.</> :
          first ? <>A {first.sample ? 'sample ' : ''}note from <b>{first.from}</b> is waiting inside a story.</> :
          'Leave a friend a message to find while they read.'}</div>
        <small>{first ? 'Finish a matching scene to open it.' : 'Choose a moment or pin it to a passage.'}</small>
      </div>
      <Button action={first ? 'hint' : 'compose'} className="link">{first ? 'See hint' : 'Create capsule'}</Button>
    </section>
    <div className="grid">{books.map(book => <BookCard key={book.id} book={book} progress={state.reading[book.id]}/>)}</div>
  </main>;
}

const capsuleTabs = [['waiting','Sealed','No sealed capsules yet.'],['open','Discovered','Notes you find while reading will appear here.'],['outgoing','Created','Your own notes and replies will appear here.']];

function CapsuleList({state, filter}) {
  const tabs = capsuleTabs.map(([key,label,empty]) => ({
    key, label, empty, entries:state.notes.map((note,index)=>({note,index})).filter(({note})=>note.box===key)
  }));
  const selected = tabs.find(tab => tab.key === filter);
  return <main className="shell narrow">
    <div className="page-head"><h1>Your <em>capsules</em></h1><Button action="import" icon="download">Import capsule</Button></div>
    <div className="tabs">{tabs.map(tab =>
      <Button key={tab.key} action="tab" value={tab.key} className={`tab ${tab === selected ? 'selected' : ''}`}>
        {tab.label} {tab.entries.length}
      </Button>)}</div>
    <div className="list">
      {selected.entries.length ? selected.entries.toReversed().map(({note,index}) => <article className="item" key={note.id}>
        <Stamp locked={note.box === 'waiting'}/>
        <div className="fill">
          <b>{note.replyTo ? 'Reply' : 'Note'} from {note.from}</b>{note.sample && <small> · Sample</small>}
          <small className="sub">{note.audio ? 'Voice capsule' : 'Written capsule'} · {
            note.box === 'waiting' ? 'Sealed' : note.where || (note.box === 'outgoing' ? 'Saved here' : note.replyTo ? 'Reply received' : 'Ready')
          }</small>
        </div>
        <div className="row">
          <Button action={note.box === 'waiting' ? 'hint' : 'view'} value={index}>{note.box === 'waiting' ? 'See hint' : 'Open'}</Button>
          <Button action="remove" value={index} icon="trash" className="icon" label="Delete capsule"/>
        </div>
      </article>) : <div className="empty">
        <Icon name="inbox" size={32}/><p>{selected.empty}</p>
        <Button action={filter === 'open' ? 'shelf' : 'compose'} className="primary">{filter === 'open' ? 'Choose a story' : 'Leave a note'}</Button>
      </div>}
    </div>
    <p className="muted">Capsules stay in this browser. Export a capsule from Created to share it privately.</p>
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
  return {book:book.id, page, paragraph, start, end:start + line.length, line};
}

function HighlightedText({text, pins}) {
  const ranges = pins.map(({note}) => [note.anchor.start ?? 0, note.anchor.end ?? text.length]);
  if (!ranges.length) return text;
  const edges = [...new Set([0,text.length,...ranges.flat()])].sort((a,b)=>a-b);
  return edges.slice(0,-1).map((start,i) => {
    const part = text.slice(start,edges[i+1]);
    return ranges.some(([from,to])=>start>=from && start<to)
      ? <mark key={start}>{part}</mark> : <React.Fragment key={start}>{part}</React.Fragment>;
  });
}

function Reader({book, page, state, waiting, onSelection}) {
  const prose = useRef(null);
  const selectionRef = useRef(null);
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    function update() {
      selectionRef.current = selectedPassage(prose.current, book, page);
      setHasSelection(Boolean(selectionRef.current));
    }
    document.addEventListener('selectionchange', update);
    update();
    return () => document.removeEventListener('selectionchange', update);
  }, [book,page]);

  const entries = state.notes.map((note,index)=>({note,index}));
  const hits = entries.filter(({note})=>note.box==='open' && note.foundIn===book.id && note.foundOn===page);
  const pinned = entries.filter(({note})=>note.box!=='waiting' && note.anchor?.book===book.id && note.anchor.page===page);
  return <>
    <header>
      <div className="bar readbar">
        <Button action="shelf" icon="left" className="textbtn">Bookshelf</Button>
        <span className="current">{book.title}</span>
        <div className="row">
          <Button action="share" value={book.id} icon="upload" className="icon" label="Share book"/>
          <Button action="type" className="icon" label="Reading settings">Aa</Button>
          <Button action="compose" icon="mic" className="icon" label="Leave a note"/>
        </div>
      </div>
      <div className="meter"><div style={{width:`${(page + 1) / book.scenes.length * 100}%`}}/></div>
    </header>
    <main className="paper">
      <div className="over">{book.title} <span>·</span> Scene {page + 1} of {book.scenes.length}</div>
      <h1>{page === 0 ? book.title : book.location || `Scene ${page + 1}`}</h1>
      <p className="passage-help">Select text within a paragraph to add a note, or use the bookmark to note the full paragraph.</p>
      <div ref={prose} className="prose" style={{fontSize:`${[1.1,1.32,1.56,1.8][state.prefs.size]}rem`}}>
        {book.scenes[page].map((text,i) => {
          const pins = pinned.filter(({note})=>(note.anchor.paragraph ?? book.scenes[page].indexOf(note.anchor.line))===i);
          return <div key={i} className="passage">
            <p><span data-passage={i}><HighlightedText text={text} pins={pins}/></span>
              <Button action="pin" value={i} icon="mark" className="pin" label={`Leave a note at paragraph ${i + 1}`}/>
            </p>
            {pins.length > 0 && <div className="passage-notes">{pins.map(({note,index})=>
              <Button key={index} action="view" value={index} className="link" icon={note.audio ? 'sound' : 'inbox'}>
                {note.box === 'outgoing' ? 'Your' : `${note.from}’s`} {note.audio ? 'voice note' : 'text note'}
              </Button>)}</div>}
          </div>;
        })}
      </div>
      {hasSelection && <Button className="primary selection-note" icon="edit"
        onPointerDown={event=>event.preventDefault()}
        onClick={()=>{
          if (!selectionRef.current) return;
          const anchor = selectionRef.current;
          window.getSelection()?.removeAllRanges();
          onSelection(anchor);
        }}>Add note to selection</Button>}
      {hits.filter(({note})=>!note.anchor).map(({note,index})=>
        <Button key={index} action="view" value={index} icon="inbox" className="notice discovered">Open {note.from}’s note</Button>)}
      <div className="pager">
        {page > 0 ? <Button action="prev" icon="left" className="textbtn">Previous</Button> : <span/>}
        <Button action="next" className="primary">{page === book.scenes.length - 1 ? 'Finish story' : 'Finish scene'}</Button>
      </div>
      <p className="footnote">{waiting.length ? 'Sealed notes are checked at each scene break.' : 'Your place is saved in this browser.'}</p>
    </main>
  </>;
}

function App(props) {
  const waiting = props.state.notes.filter(note=>note.box==='waiting');
  return <>
    {props.inMemory && <div className="alert">Temporary session only. Export your books and capsules before leaving.</div>}
    {props.screen === 'reader' ? <Reader key={`${props.book.id}/${props.page}`} {...props} waiting={waiting}/> : <>
      <Header screen={props.screen} waiting={waiting}/>
      {props.screen === 'shelf' ? <Shelf {...props} waiting={waiting}/> : <CapsuleList {...props}/>}
      <footer>
        {props.authorServer && <Button action="sarvam" icon="sound" className="textbtn">Sarvam AI</Button>}
        <Button action="help" className="textbtn">How it works</Button>
        <Button action="privacy" icon="lock" className="textbtn">Storage &amp; privacy</Button>
      </footer>
    </>}
  </>;
}

export function createReaderView(container) {
  const root = createRoot(container);
  return props => flushSync(()=>root.render(<App {...props}/>));
}
