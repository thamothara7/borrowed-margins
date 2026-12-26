import {build} from 'esbuild';
import {cp, mkdir, rm} from 'node:fs/promises';

await rm('dist', {recursive: true, force: true});
await mkdir('dist', {recursive: true});
await cp('public', 'dist', {recursive: true});

await build({
  entryPoints: ['client/app.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  outfile: 'dist/ui.js',
  define: {'process.env.NODE_ENV': JSON.stringify('production')}
});

const pdf = 'node_modules/pdfjs-dist/';
await mkdir('dist/pdf', {recursive: true});
for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
  await cp(pdf + folder, 'dist/pdf/' + folder, {recursive: true});
}
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  await cp(pdf + 'build/' + file, 'dist/pdf/' + file);
}
await cp(pdf + 'LICENSE', 'dist/pdf/LICENSE.txt');
