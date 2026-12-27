import React, {useState} from 'react';
import {discoverBooks} from '../lib/discover-books.js';

export function DiscoverBooks({books, onAdd, onRead}) {
  const [search,setSearch]=useState('');
  const [pending,setPending]=useState(null);
  const [error,setError]=useState('');
  const [added,setAdded]=useState([]);
  const matches=discoverBooks.filter(book=>`${book.title} ${book.author} ${book.category}`.toLowerCase().includes(search.toLowerCase().trim()));
  async function add(book){
    if(pending)return;
    setPending(book.id);setError('');
    try{await onAdd(book);setAdded(current=>[...current,book.id]);}
    catch(err){setError(err.message||'Could not add this book. Please try again.');}
    finally{setPending(null);}
  }
  return <div className="discover-books">
    <p>Choose your next read. Books are saved to your library when you add them.</p>
    <label htmlFor="discover-search">Find a starter book</label>
    <input id="discover-search" type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Title, author or genre"/>
    <p className="error" role="alert">{error}</p>
    <div className="discover-grid">{matches.map(book=>{
      const inLibrary=books.some(item=>item.id===book.id)||added.includes(book.id);
      return <article className="discover-book" key={book.id}>
        <div className="discover-cover" style={{background:book.color}} aria-hidden="true"><span>{book.title}</span><small>{book.author}</small></div>
        <div className="discover-description"><small>{book.category}</small><h3>{book.title}</h3><p>{book.author}</p><p>{book.description}</p>
          {book.source?<a href={book.source} target="_blank" rel="noreferrer">Project Gutenberg edition ↗</a>:<small>Original story · Includes a sample margin note</small>}
          <button type="button" className={inLibrary?'outline':'primary'} disabled={Boolean(pending)} onClick={()=>inLibrary?onRead(book.id):add(book)}>{pending===book.id?'Adding…':inLibrary?'Read book':'Add to library'}</button>
        </div>
      </article>;
    })}</div>
    {!matches.length&&<p className="empty">No matching starter books. Try another title or author.</p>}
    <div className="discover-sources"><h3>Explore more books</h3><p>Download an EPUB or text file from these collections, then use Import book.</p><div><a href="https://standardebooks.org/ebooks" target="_blank" rel="noreferrer">Standard Ebooks ↗</a><a href="https://www.projectmadurai.org/" target="_blank" rel="noreferrer">Tamil literature · Project Madurai ↗</a><a href="https://www.gutenberg.org/" target="_blank" rel="noreferrer">Project Gutenberg ↗</a></div></div>
  </div>;
}
