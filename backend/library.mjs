import pg from 'pg';
import {bookPacket,readBookPacket} from '../dist/exchange.js';
import {json,publicCloudConfig} from './cloud-config.mjs';

export const maxBackupBytes=4_000_000;
let pool, initialized;
const validId=/^[a-z0-9-]{1,64}$/i;
function database(){
  pool??=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3,
    connectionTimeoutMillis:4000,idleTimeoutMillis:10000,statement_timeout:8000});
  return pool;
}
async function schema(db){
  initialized??=db.query(`CREATE TABLE IF NOT EXISTS bm_library (
    provider text NOT NULL, owner text NOT NULL, book_id text NOT NULL,
    title text NOT NULL, packet text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, owner, book_id)
  )`).catch(error=>{initialized=undefined;throw error;});
  await initialized;
}

export async function libraryRequest(request,{transport=fetch}={}){
  const config=publicCloudConfig();
  if(!config.library)return json({error:'Account backups are unavailable on this server.'},503);
  if(!['GET','PUT'].includes(request.method))return json({error:'Method not allowed.'},405);
  const provider=request.headers.get('X-BM-Provider');
  const authorization=request.headers.get('Authorization');
  if(!['google','dropbox'].includes(provider)||!config.oauth[provider]||
      !/^Bearer [^\s]+$/.test(authorization||''))return json({error:'Sign in to access account backups.'},401);
  try {
    const identity=await transport(provider==='google'?'https://openidconnect.googleapis.com/v1/userinfo':
      'https://api.dropboxapi.com/2/users/get_current_account',{
      method:provider==='google'?'GET':'POST',headers:{Authorization:authorization},redirect:'error',
      signal:AbortSignal.timeout(6000)
    });
    if(!identity.ok)return json({error:'Reconnect with account access to use backups.'},401);
    const data=await identity.json();
    const owner=provider==='google'?data.sub:data.account_id;
    if(typeof owner!=='string'||!owner||owner.length>255)return json({error:'Provider account could not be verified.'},401);
    const id=new URL(request.url).searchParams.get('id');
    if(id&&!validId.test(id))return json({error:'Invalid book ID.'},400);
    const db=database();
    if(request.method==='PUT'){
      if(!id || !request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Expected a book package.'},400);
      if(Number(request.headers.get('content-length'))>maxBackupBytes)return json({error:'Account backups are limited to 4 MB.'},413);
      const buffer=await request.arrayBuffer();
      if(buffer.byteLength>maxBackupBytes)return json({error:'Account backups are limited to 4 MB.'},413);
      let parsed,packet;
      try {
        parsed=readBookPacket(new TextDecoder().decode(buffer));
        if(parsed.book.id!==id)throw Error();
        packet=bookPacket(parsed.book,parsed.notes);
      } catch {return json({error:'Invalid book package.'},400);}
      await schema(db);
      await db.query(`INSERT INTO bm_library(provider,owner,book_id,title,packet) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(provider,owner,book_id) DO UPDATE SET title=excluded.title,packet=excluded.packet,updated_at=now()`,
        [provider,owner,id,parsed.book.title,packet]);
      return json({saved:true});
    }
    await schema(db);
    if(id){
      const {rows}=await db.query('SELECT packet FROM bm_library WHERE provider=$1 AND owner=$2 AND book_id=$3',[provider,owner,id]);
      if(!rows.length)return json({error:'Backup not found.'},404);
      return new Response(rows[0].packet,{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
    }
    const {rows}=await db.query('SELECT book_id AS id,title AS name,updated_at AS "modifiedTime" FROM bm_library WHERE provider=$1 AND owner=$2 ORDER BY updated_at DESC LIMIT 101',[provider,owner]);
    return json({files:rows.slice(0,100),truncated:rows.length>100});
  } catch {return json({error:'Account backups are temporarily unavailable.'},503);}
}
