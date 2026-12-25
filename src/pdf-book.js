import {maxBookText} from '../dist/exchange.js';

export async function readPdf(file) {
  if(location.protocol==='file:') throw Error('Open the hosted or local server edition to import PDFs.');
  const assets = new URL('pdf/',document.baseURI);
  const pdfjs = await import(new URL('pdf.min.mjs',assets).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs',assets).href;
  const task = pdfjs.getDocument({
    data:await file.arrayBuffer(), cMapUrl:new URL('cmaps/',assets).href,
    cMapPacked:true, standardFontDataUrl:new URL('standard_fonts/',assets).href,
    wasmUrl:new URL('wasm/',assets).href, iccUrl:new URL('iccs/',assets).href,
    isEvalSupported:false, stopAtErrors:true
  });
  try {
    const pdf = await task.promise;
    if(pdf.numPages>1500)throw Error('Choose a PDF with 1,500 pages or fewer.');
    const metadata = (await pdf.getMetadata().catch(()=>null))?.info || {};
    const pages=[];
    let length=0;
    let thumbnail;
    for(let index=1;index<=pdf.numPages;index++){
      const page=await pdf.getPage(index);
      try {
        if(index===1)thumbnail=await renderCover(page,pdfjs.AnnotationMode.DISABLE).catch(()=>undefined);
        const {items}=await page.getTextContent();
        const text=items.map(item=>typeof item.str==='string'?item.str+(item.hasEOL?'\n':' '):'')
          .join('').replace(/[ \t]+\n/gu,'\n').trim();
        if(!text)continue;
        length+=text.length+2;
        if(length>maxBookText)throw Error('This book exceeds the 2 million character limit.');
        pages.push(text);
      } finally {page.cleanup();}
    }
    if(!pages.length)throw Error('This PDF has no selectable text. Run OCR before importing it.');
    const title=typeof metadata.Title==='string'?metadata.Title.trim():'';
    const author=typeof metadata.Author==='string'?metadata.Author.trim().slice(0,120):undefined;
    return {text:pages.join('\n\n'),title,author,thumbnail};
  } catch(error) {
    if(error.name==='PasswordException')throw Error('Unlock the PDF before importing it.');
    throw error;
  } finally {await task.destroy();}
}

async function renderCover(page,annotationMode){
  const size=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:480/Math.max(size.width,size.height)});
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.ceil(viewport.width));
  canvas.height=Math.max(1,Math.ceil(viewport.height));
  await page.render({canvas,viewport,annotationMode}).promise;
  return canvas.toDataURL('image/jpeg',.82);
}
