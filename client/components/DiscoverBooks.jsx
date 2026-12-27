import React, {useState} from 'react';
import {discoverBooks} from '../lib/discover-books.js';
import {paths} from '../lib/icons.js';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';
import {GlareHover} from './reactbits/GlareHover.jsx';

function DiscoverIcon({name, size = 15}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

export function DiscoverBooks({books = [], onAdd, onRead}) {
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [added, setAdded] = useState([]);

  const query = search.toLowerCase().trim();
  const matches = discoverBooks.filter(book =>
    `${book.title} ${book.author} ${book.category} ${book.description}`.toLowerCase().includes(query)
  );

  async function add(book) {
    if (pending) return;
    setPending(book.id);
    setError('');
    try {
      await onAdd(book);
      setAdded(current => current.includes(book.id) ? current : [...current, book.id]);
    } catch (err) {
      setError(err?.message || 'Could not add this book. Please try again.');
    } finally {
      setPending(null);
    }
  }

  return <div className="discover-books">
    <p className="discover-lead">Pick a starter read to open right away. Classics include their full Project Gutenberg license at the end.</p>

    <label className="discover-search">
      <DiscoverIcon name="search" size={16}/>
      <input
        id="discover-search"
        type="search"
        aria-label="Find a starter book"
        value={search}
        onChange={event => setSearch(event.target.value)}
        placeholder="Search title, author, or genre"
      />
    </label>

    {error && <p className="error" role="alert">{error}</p>}

    <div className="discover-grid">
      {matches.map((book, idx) => {
        const inLibrary = books.some(item => item.id === book.id) || added.includes(book.id);
        return <AnimatedContent key={book.id} delay={idx * 45} distance={10}>
        <article className="discover-book">
          <GlareHover className="discover-cover-wrap">
            <div className="discover-cover" style={{background: book.color}} aria-hidden="true">
              <span className="discover-cover-title">{book.title}</span>
              <small className="discover-cover-author">{book.author}</small>
            </div>
          </GlareHover>
          <div className="discover-description">
            <span className="discover-cat">{book.category}</span>
            <h3>{book.title}</h3>
            <p className="discover-author">{book.author}</p>
            <p className="discover-summary">{book.description}</p>
            {book.source ? (
              <a className="discover-edition" href={book.source} target="_blank" rel="noreferrer noopener">
                Project Gutenberg edition
                <DiscoverIcon name="link" size={12}/>
              </a>
            ) : (
              <small className="discover-note">Original short story · Ready to read and listen</small>
            )}
            <button
              type="button"
              className={inLibrary ? 'outline' : 'primary'}
              disabled={Boolean(pending)}
              aria-busy={pending === book.id}
              onClick={() => inLibrary ? onRead(book.id) : add(book)}
            >
              {pending === book.id ? 'Adding…' : inLibrary ? 'Read book' : 'Add to library'}
            </button>
          </div>
        </article>
        </AnimatedContent>;
      })}
    </div>

    {!matches.length && (
      <div className="discover-empty">
        <p>No matching starter books. Try another title or author.</p>
        <button type="button" className="outline" onClick={() => setSearch('')}>Clear search</button>
      </div>
    )}

    <div className="discover-sources">
      <h3>Explore more collections</h3>
      <p>Download an EPUB or text file from these archives, then bring it in with <b>Import book</b>.</p>
      <div className="discover-source-links">
        <a href="https://standardebooks.org/ebooks" target="_blank" rel="noreferrer noopener">Standard Ebooks</a>
        <a href="https://www.projectmadurai.org/" target="_blank" rel="noreferrer noopener">Tamil literature · Project Madurai</a>
        <a href="https://www.gutenberg.org/" target="_blank" rel="noreferrer noopener">Project Gutenberg</a>
      </div>
    </div>
  </div>;
}
