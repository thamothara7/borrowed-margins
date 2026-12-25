// Make a single offline HTML file for both readers. All input files are project assets.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {Script} from 'node:vm';
const text=f=>readFile('dist/'+f,'utf8');
const inline=async(f,type)=>'data:'+type+';base64,'+(await readFile('dist/'+f)).toString('base64');
const html=await text('index.html');
let css=await text('style.css');
for (const m of [...css.matchAll(/url\((art\/[^)]+\.ttf)\)/g)])css=css.replace(m[0],'url('+await inline(m[1],'font/ttf')+')');
css=':root{--art:url('+await inline('art/stories.webp','image/webp')+')}\n'+css.replaceAll('url(art/stories.webp)','var(--art)');
const licenses=await Promise.all(['Fraunces','DMSans'].map(n=>text('art/'+n+'-license.txt')));
const js=(await text('ui.js')).replace(/<\/script/gi,'<\\/script');
new Script(js);
const out=html.replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+css+'</style>\n<!--\n'+licenses.join('\n').replaceAll('--','—')+'\n-->')
.replace('<script type="module" src="ui.js"></script>',()=>'<script>'+js+'</script>');
await mkdir('portable',{recursive:true});
await writeFile('portable/Borrowed_Margins.html',out);
