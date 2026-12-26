import {build} from 'esbuild';
import {cp, mkdir, rm} from 'node:fs/promises';

await build({
  entryPoints:['dist/app.js'], bundle:true, format:'iife', minify:true, outfile:'dist/ui.js',
  define:{
    'process.env.NODE_ENV':JSON.stringify('production'),
    'process.env.BM_GOOGLE_CLIENT_ID':JSON.stringify(process.env.BM_GOOGLE_CLIENT_ID || ''),
    'process.env.BM_DROPBOX_APP_KEY':JSON.stringify(process.env.BM_DROPBOX_APP_KEY || ''),
    'process.env.BM_GOOGLE_API_KEY':JSON.stringify(process.env.BM_GOOGLE_API_KEY || ''),
    'process.env.BM_GOOGLE_APP_ID':JSON.stringify(process.env.BM_GOOGLE_APP_ID || '')
  }
});
const pdf = 'node_modules/pdfjs-dist/';
await rm('dist/pdf',{recursive:true,force:true});
await mkdir('dist/pdf',{recursive:true});
for (const folder of ['cmaps','iccs','standard_fonts','wasm']) {
  await cp(pdf+folder,'dist/pdf/'+folder,{recursive:true});
}
for (const file of ['pdf.min.mjs','pdf.worker.min.mjs']) {
  await cp(pdf+'build/'+file,'dist/pdf/'+file);
}
await cp(pdf+'LICENSE','dist/pdf/LICENSE.txt');
