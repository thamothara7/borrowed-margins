import {copyFile, mkdir, readdir, rm} from 'node:fs/promises';

const out = new URL('../site/', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
await rm(out, {recursive:true, force:true});
await mkdir(new URL('art/',out), {recursive:true});
for(const file of ['index.html','style.css','ui.js']){
  await copyFile(new URL(file,dist),new URL(file,out));
}
for(const entry of await readdir(new URL('art/',dist),{withFileTypes:true})){
  if(entry.isFile() && /\.(?:ttf|txt|webp)$/i.test(entry.name)){
    await copyFile(new URL('art/'+entry.name,dist),new URL('art/'+entry.name,out));
  }
}
await copyFile(
  new URL('../portable/Borrowed_Margins.html',import.meta.url),
  new URL('Borrowed_Margins.html',out)
);
