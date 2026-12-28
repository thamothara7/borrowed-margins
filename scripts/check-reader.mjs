// Run after npm run build:preview. Serve only the preview's assets under a
// project path, and intercept AI requests so this check never calls a provider.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const origin='https://reader.test';
const prefix='/borrowed-margins/';
const url=origin+prefix;
const root=new URL('../site/',import.meta.url);
const browser=await chromium.launch();
try{
  const context=await browser.newContext({reducedMotion:'reduce'});
  let releaseConfig;
  const configReady=new Promise(resolve=>{releaseConfig=resolve;});
  const detections=[];
  await context.route('**/*',async route=>{
    const request=route.request();
    const {origin:host,pathname}=new URL(request.url());
    if(host!==origin)return route.abort();
    if(pathname==='/api/cloud-config'){
      await configReady;
      return route.fulfill({json:{ai:true}});
    }
    if(pathname==='/api/detect-language'){
      detections.push(request.postDataJSON().text);
      return route.fulfill({json:{languageCode:'ta-IN'}});
    }
    if(pathname.startsWith('/api/'))return route.fulfill({json:{}});
    if(!pathname.startsWith(prefix))return route.fulfill({status:404});
    const path=fileURLToPath(new URL(pathname.slice(prefix.length)||'index.html',root));
    return route.fulfill({path});
  });

  const first=await context.newPage();
  const second=await context.newPage();
  context.setDefaultTimeout(7000);
  await first.goto(url,{waitUntil:'domcontentloaded'});
  await first.locator('[data-a=discover]').first().waitFor({timeout:2000});
  releaseConfig();
  await second.goto(url);
  await second.locator('[data-a=discover]').first().waitFor();
  async function addBook(page,title){
    await page.locator('[data-a=add]').first().click();
    await page.getByText('Paste text',{exact:true}).click();
    await page.locator('#paste-title').fill(title);
    await page.locator('#paste-body').fill('A synthetic paragraph for the browser test. '.repeat(30));
    await page.getByRole('button',{name:'Add to library'}).click();
    await page.getByText('Auto-saved',{exact:true}).waitFor();
  }
  await addBook(first,'First tab book');
  await addBook(second,'Second tab book');
  await second.locator('[data-a=theme]').first().click();
  await second.reload();
  await second.getByRole('button',{name:'Story options for First tab book'}).waitFor();
  await second.getByRole('button',{name:'Story options for Second tab book'}).click();
  await second.locator('dialog [data-a=read]').click();
  await second.getByRole('button',{name:'Back to bookshelf'}).click();
  assert.deepEqual(detections,[],'Import and opening the reader must keep text local');
  const options=second.getByRole('button',{name:'Story options for Second tab book'});
  await options.click();
  await second.getByText('Book language',{exact:true}).click();
  await second.locator('#book-language').selectOption('hi-IN');
  await second.getByRole('button',{name:'Save language'}).click();
  assert.deepEqual(detections,[]);
  await options.click();
  await second.getByText('Book language',{exact:true}).click();
  assert.equal(await second.locator('#book-language').inputValue(),'hi-IN');
  await second.getByRole('button',{name:'Detect language with Sarvam'}).click();
  await second.waitForFunction(()=>document.querySelector('#book-language')?.value==='ta-IN');
  assert.equal(detections.length,1);
  assert.equal(detections[0].length,800);
  await second.getByText('Book language',{exact:true}).click();
  assert.equal(await second.locator('#book-language').inputValue(),'ta-IN');
  await second.keyboard.press('Escape');

  await second.locator('[data-a=discover]').first().click();
  const classic=second.locator('article').filter({has:second.getByRole('heading',{name:/Alice/})});
  await classic.getByRole('button').click();
  await classic.getByRole('button',{name:'Read book'}).waitFor();
  console.log('Verified shelf startup, concurrent saves, explicit language detection, and subdirectory book imports.');
}finally{await browser.close();}
