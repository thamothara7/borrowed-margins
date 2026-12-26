import {maxBookText} from '../../shared/exchange.js';

export function extractPdfPageText(items) {
  const lines = [];
  let line = '';
  let lineY = null;
  let lineHeight = 12;
  let prevEndX = null;

  function flushLine() {
    const cleaned = line.replace(/\s+/gu, ' ').trim();
    if (cleaned) lines.push({text: cleaned, y: lineY, height: lineHeight});
    line = '';
    prevEndX = null;
  }

  for (const item of items) {
    if (typeof item?.str !== 'string') continue;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform ? transform[4] : null;
    const y = transform ? transform[5] : null;
    const height = item.height > 0 ? item.height : (transform ? Math.hypot(transform[2], transform[3]) || 12 : 12);

    if (line && y !== null && lineY !== null && Math.abs(y - lineY) > Math.max(lineHeight, height) * 0.6) {
      flushLine();
    }
    if (lineY === null && y !== null) lineY = y;
    if (!line) {
      lineY = y;
      lineHeight = height;
    }

    const str = item.str;
    if (str) {
      if (line && !/\s$/u.test(line) && !/^\s/u.test(str)) {
        const gap = x !== null && prevEndX !== null ? x - prevEndX : null;
        if (gap === null || gap > height * 0.16) line += ' ';
      }
      line += str;
    }
    if (x !== null && typeof item.width === 'number') prevEndX = x + item.width;
    else prevEndX = null;

    if (item.hasEOL) flushLine();
  }
  flushLine();

  if (!lines.length) return '';
  const paragraphs = [lines[0].text];
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const curr = lines[i];
    const gap = prev.y !== null && curr.y !== null ? Math.abs(prev.y - curr.y) : null;
    const baseHeight = Math.max(prev.height, curr.height, 10);
    const shortEnd = prev.text.length < 52 && /[.!?…]["'”’)]?$/u.test(prev.text) && /^[\p{Lu}\d•\-–—“‘"'(]/u.test(curr.text);
    const newPara = (gap !== null && gap > baseHeight * 1.45) || shortEnd;

    if (newPara) {
      paragraphs.push(curr.text);
    } else {
      const last = paragraphs[paragraphs.length - 1];
      if (/[\p{L}]-\u00AD?$/u.test(last) && /^[\p{Ll}]/u.test(curr.text)) {
        paragraphs[paragraphs.length - 1] = last.slice(0, -1) + curr.text;
      } else {
        paragraphs[paragraphs.length - 1] = last + ' ' + curr.text;
      }
    }
  }
  return paragraphs.join('\n\n').trim();
}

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
        const text=extractPdfPageText(items);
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
