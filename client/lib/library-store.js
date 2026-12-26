const requestValue=request=>new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

export async function openLibrary(){
  const request=indexedDB.open('borrowed-margins',2);
  request.onupgradeneeded=()=>{
    const db=request.result;
    if(!db.objectStoreNames.contains('shelf'))db.createObjectStore('shelf');
    if(!db.objectStoreNames.contains('books'))db.createObjectStore('books',{keyPath:'id'});
  };
  const db=await requestValue(request);
  db.onversionchange=()=>db.close();
  const tx=db.transaction(['shelf','books']);
  const [metadata,stored]=await Promise.all([
    requestValue(tx.objectStore('shelf').get('state')),
    requestValue(tx.objectStore('books').getAll())
  ]);
  let saved=new Map(stored.map(book=>[book.id,book]));
  let initial;
  if(metadata){
    const {bookOrder,...state}=metadata;
    initial=Array.isArray(bookOrder)
      ? {...state,books:bookOrder.flatMap(id=>saved.has(id)?[saved.get(id)]:[])}
      : state;
  }

  function write(state, revision){
    const {books,...other}=state;
    const metadata=structuredClone({...other,bookOrder:books.map(book=>book.id)});
    const next=new Map(books.map(book=>[book.id,book]));
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['shelf','books'],'readwrite');
      const shelf=tx.objectStore('shelf');
      const store=tx.objectStore('books');
      const previous=shelf.get('state');
      previous.onsuccess=()=>{
        if((previous.result?.rev||0)!==revision){tx.abort();return;}
        for(const [id,book] of next)if(saved.get(id)!==book)store.put(book);
        for(const id of saved.keys())if(!next.has(id))store.delete(id);
        shelf.put(metadata,'state');
      };
      tx.oncomplete=()=>{saved=next;resolve();};
      tx.onabort=()=>reject(tx.error||Error('The library changed in another tab.'));
    });
  }

  return {initial,write};
}
