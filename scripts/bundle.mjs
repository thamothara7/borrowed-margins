// Make a single offline HTML file for both readers. All input files are project assets.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {Script} from 'node:vm';

const text = f => readFile('dist/' + f, 'utf8');
const inline = async (f, type) => 'data:' + type + ';base64,' + (await readFile('dist/' + f)).toString('base64');

let html = await text('index.html');
const favicon = await inline('favicon.svg', 'image/svg+xml');
html = html.replaceAll('href="favicon.svg"', () => `href="${favicon}"`);

let css = await text('style.css');
for (const m of [...css.matchAll(/url\((art\/[^)]+\.(ttf|woff2|webp))\)/g)]) {
  css = css.replace(m[0], 'url(' + await inline(m[1], m[2] === 'webp' ? 'image/webp' : 'font/' + m[2]) + ')');
}
const licenses = await Promise.all(['Fraunces', 'DMSans', 'Figtree'].map(n => text('art/' + n + '-license.txt')));
const themeInit = await text('theme-init.js');
const js = (await text('ui.js')).replace(/<\/script/gi, '<\\/script');
new Script(js);

const starterBooks = Object.fromEntries(await Promise.all(
  ['alice.txt', 'pride-and-prejudice.txt', 'sherlock-holmes.txt'].map(async name => [name, await text('books/' + name)])
));
const starterJson = JSON.stringify(starterBooks).replaceAll('<', '\\u003c');

const recordings = await Promise.all(['0-0','0-1','1-0','1-1'].map(async position => {
  const name = 'window-' + position + '.mp3';
  const bytes = await readFile('dist/books/narration/' + name);
  return '<script type="application/octet-stream" id="' + name + '">' + bytes.toString('base64') + '</script>';
}));
const out = html
  .replace('<script src="theme-init.js"></script>', () => '<script>' + themeInit + '</script>')
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + css + '</style>\n<!--\n' + licenses.join('\n').replaceAll('--', '—') + '\n-->')
  .replace('<script type="module" src="ui.js"></script>', () => recordings.join('') + '<script type="application/json" id="starter-books">' + starterJson + '</script><script>' + js + '</script>');

await mkdir('portable', {recursive: true});
await writeFile('portable/Borrowed_Margins.html', out);
