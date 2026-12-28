// Exercise a disposable local deployment with independent author and reader storage.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

let origin;
let server;
if(process.argv[2]){
  origin=new URL(process.argv[2]).origin;
}else{
  const database=new URL(process.env.BM_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(database.hostname) && database.pathname==='/bm_audit_test');
  process.env.DATABASE_URL=database.href;
  const {createApp}=await import('../backend/server.mjs');
  server=createApp({apiKey:''});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
}
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
let browser;
try{
  browser=await chromium.launch();
  const author=await browser.newPage({reducedMotion:'reduce'});
  await author.route('https://**/*',route=>route.abort());
  await author.goto(origin);
  await author.locator('[data-a=discover]').first().click();
  const story=author.locator('article').filter({has:author.getByRole('heading',{name:'The Window Seat'})});
  await story.getByRole('button',{name:'Add to library'}).click();
  await story.getByRole('button',{name:'Read book'}).click();
  await author.locator('[data-a=next]').click();
  await author.getByRole('button',{name:'Leave a note at paragraph 2'}).click();
  await author.getByLabel('Your name').fill('Fixture reader');
  const message='I remembered this passage when the bus stopped.';
  await author.locator('#body').fill(message);
  await author.getByRole('button',{name:'Seal capsule'}).click();
  await author.getByRole('button',{name:'Share with book'}).click();
  await author.getByText('Anyone with link',{exact:true}).first().click();
  await author.getByRole('button',{name:'Create share link'}).click();
  const link=await author.locator('#book-link').inputValue();
  assert.match(new URL(link).hash,/^#book=[\w-]+&key=[\w-]+$/);

  const reader=await browser.newPage({reducedMotion:'reduce'});
  await reader.route('https://**/*',route=>route.abort());
  await reader.goto(link);
  await reader.getByText('End-to-end encrypted',{exact:true}).waitFor();
  await reader.getByRole('button',{name:'Import shared book'}).click();
  await reader.getByRole('button',{name:'Start reading'}).click();
  await reader.locator('[data-a=next]').click();
  assert.equal(await reader.locator('dialog[open]').count(),0);
  await reader.locator('[data-a=next]').click();
  await reader.getByRole('heading',{name:'You found a note'}).waitFor();
  await reader.locator('dialog [data-a=view]').click();
  await reader.getByText(message,{exact:true}).waitFor();
  console.log('Verified an encrypted share and a second-scene capsule reveal in a fresh browser.');
}finally{
  await browser?.close();
  if(server){
    await new Promise(resolve=>server.close(resolve));
    const {closeDatabase}=await import('../backend/db.mjs');
    const {closeCache}=await import('../backend/cache.mjs');
    await Promise.all([closeDatabase(),closeCache()]);
  }
}
