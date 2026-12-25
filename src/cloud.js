import {Dropbox, DropboxAuth} from 'dropbox';
import {maxBookPacket} from '../dist/exchange.js';

const driveScope='https://www.googleapis.com/auth/drive.file';
const dropboxScopes=['files.metadata.read','files.content.read','files.content.write'];
const defaults={
  google:process.env.BM_GOOGLE_CLIENT_ID||'',
  dropbox:process.env.BM_DROPBOX_APP_KEY||''
};
const settingsKey='bm-cloud-settings';
const pendingKey='bm-dropbox-oauth';
const queryStatePrefix='bmdb_';
const accounts=new Map();
let gis;
export const cloudSupported=()=>isSecureContext && /^https?:$/.test(location.protocol);

export function getCloudSettings(){
  try {return {...defaults,...JSON.parse(localStorage.getItem(settingsKey)||'{}')};}
  catch {return {...defaults};}
}
export function setCloudSettings(settings){
  const clean={google:settings.google.trim(),dropbox:settings.dropbox.trim()};
  if(clean.google && !/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clean.google))throw Error('Enter a Google web client ID.');
  if(clean.dropbox && !/^[a-z0-9_-]{5,64}$/i.test(clean.dropbox))throw Error('Enter a Dropbox app key.');
  const before=getCloudSettings();
  for(const id of ['google','dropbox'])if(before[id]!==clean[id])accounts.delete(id);
  localStorage.setItem(settingsKey,JSON.stringify(clean));
  return clean;
}

export function prepareGoogle(){
  if(window.google?.accounts?.oauth2)return Promise.resolve();
  if(!gis)gis=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://accounts.google.com/gsi/client';
    script.async=true;
    script.onload=resolve;
    script.onerror=()=>{
      script.remove();
      gis=null;
      reject(Error('Google sign-in could not load. Check your internet connection.'));
    };
    document.head.append(script);
  });
  return gis;
}
function saveAccount(provider,token,seconds){
  const expires=Date.now()+Number(seconds)*1000;
  if(typeof token!=='string'||!token||!Number.isFinite(expires)||expires<=Date.now())throw Error('The provider did not issue a usable session.');
  accounts.set(provider,{token,expires});
}
export function isConnected(provider){
  const session=accounts.get(provider);
  return Boolean(session && session.expires>Date.now()+5000);
}
export function disconnect(provider){
  accounts.delete(provider);
}
function accessToken(provider){
  if(!isConnected(provider))throw Error('Your session expired. Connect again to continue.');
  return accounts.get(provider).token;
}
export async function connectGoogle(clientId){
  const oauth=window.google?.accounts?.oauth2;
  if(!oauth)throw Error('Google sign-in is still loading. Try again shortly.');
  return new Promise((resolve,reject)=>{
    const client=oauth.initTokenClient({
      client_id:clientId,scope:driveScope,include_granted_scopes:false,
      error_callback:()=>reject(Error('Google sign-in was closed or blocked. Allow pop-ups and try again.')),
      callback:response=>{
        try {
          if(response.error || !oauth.hasGrantedAllScopes(response,driveScope))throw Error('Google Drive access was declined.');
          saveAccount('google',response.access_token,response.expires_in);
          resolve();
        } catch(error){reject(error);}
      }
    });
    client.requestAccessToken({prompt:'select_account'});
  });
}

const redirectUri=()=>new URL('./',location.href).href;
export async function connectDropbox(clientId){
  const auth=new DropboxAuth({clientId});
  const state=queryStatePrefix+crypto.randomUUID();
  const returnTo=redirectUri();
  const target=await auth.getAuthenticationUrl(returnTo,state,'code','online',dropboxScopes,'none',true);
  sessionStorage.setItem(pendingKey,JSON.stringify({state,clientId,returnTo,verifier:auth.getCodeVerifier(),started:Date.now()}));
  location.assign(target);
}
export async function finishDropbox(){
  if(!cloudSupported())return false;
  const url=new URL(location.href);
  const state=url.searchParams.get('state');
  if(!state?.startsWith(queryStatePrefix))return false;
  const raw=sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const code=url.searchParams.get('code');
  for(const param of ['code','state','error','error_description'])url.searchParams.delete(param);
  history.replaceState(null,'',url.pathname+url.search+url.hash);
  let pending;
  try {pending=JSON.parse(raw||'null');} catch {}
  if(!pending || state!==pending.state || pending.returnTo!==redirectUri() || Date.now()-pending.started>600_000)
    throw Error('This Dropbox sign-in expired. Start again from Cloud storage.');
  if(!code)throw Error('Dropbox access was declined.');
  try {
    const response=await fetch('https://api.dropboxapi.com/oauth2/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      body:new URLSearchParams({grant_type:'authorization_code',code,client_id:pending.clientId,
        code_verifier:pending.verifier,redirect_uri:pending.returnTo})
    });
    if(!response.ok)throw Error('Dropbox did not accept the authorization code.');
    const result=await response.json();
    saveAccount('dropbox',result.access_token,result.expires_in);
  } catch {throw Error('Dropbox sign-in could not finish. Check the app key and registered redirect URL.');}
  return true;
}

const fileApi='https://www.googleapis.com/drive/v3/files';
const uploadApi='https://www.googleapis.com/upload/drive/v3/files';
async function googleRequest(url, options={}){
  const response=await fetch(url,{
    ...options,redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{...options.headers,Authorization:'Bearer '+accessToken('google')}
  });
  if(response.status===401)disconnect('google');
  if(!response.ok)throw Error(response.status===401?'Your Google session expired. Connect again.':
    response.status===403?'Google Drive denied the request. Check app permissions and storage.':'Google Drive could not complete the request.');
  return response;
}
function dropboxClient(){
  return new Dropbox({accessToken:accessToken('dropbox'),fetch:(url,options)=>
    fetch(url,{...options,signal:AbortSignal.timeout(45000)})});
}
async function dropboxRequest(operation){
  try {return (await operation(dropboxClient())).result;}
  catch(error){
    if(error.status===401){
      disconnect('dropbox');
      throw Error('Your Dropbox session expired. Connect again.');
    }
    if(error instanceof Error && error.message.includes('session expired'))throw error;
    throw Error('Dropbox could not complete the request. Check app permissions and storage.');
  }
}

export async function listBackups(provider,cursor){
  if(provider==='google'){
    const params=new URLSearchParams({
      q:"trashed = false and appProperties has { key='bm' and value='backup' }",
      fields:'nextPageToken,files(id,name,size,modifiedTime)',pageSize:'50',orderBy:'modifiedTime desc'
    });
    if(cursor)params.set('pageToken',cursor);
    const json=await (await googleRequest(fileApi+'?'+params)).json();
    return {files:(json.files||[]).map(file=>({...file,size:Number(file.size)})),cursor:json.nextPageToken};
  }
  const data=await dropboxRequest(api=>cursor ? api.filesListFolderContinue({cursor}) :
    api.filesListFolder({path:'',limit:50,include_deleted:false}));
  return {
    files:data.entries.filter(file=>file['.tag']==='file' && file.name.toLowerCase().endsWith('.marginbook'))
      .map(file=>({id:file.id,name:file.name,size:file.size,modifiedTime:file.server_modified})),
    cursor:data.has_more?data.cursor:undefined
  };
}

export async function saveBackup(provider, name, raw){
  const file=new Blob([raw],{type:'application/json'});
  if(provider==='dropbox')return dropboxRequest(api=>api.filesUpload({
    path:'/'+name,contents:file,mode:{'.tag':'add'},autorename:true
  }));
  const meta=JSON.stringify({name,mimeType:'application/json',appProperties:{bm:'backup'}});
  if(file.size<=5_000_000){
    const boundary='bm-'+crypto.randomUUID();
    const body=new Blob([
      '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+'\r\n',
      '--'+boundary+'\r\nContent-Type: application/json\r\n\r\n',file,'\r\n--'+boundary+'--'
    ]);
    return googleRequest(uploadApi+'?uploadType=multipart',{
      method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
    });
  }
  const session=await googleRequest(uploadApi+'?uploadType=resumable',{
    method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':file.type,
      'X-Upload-Content-Length':String(file.size)},body:meta
  });
  const location=session.headers.get('Location');
  if(!location)throw Error('Google Drive did not return an upload address.');
  const path=new URL(location,uploadApi);
  if(path.origin!==new URL(uploadApi).origin||path.pathname!==new URL(uploadApi).pathname)
    throw Error('Google Drive returned an unexpected upload address.');
  return googleRequest(path,{
    method:'PUT',headers:{'Content-Type':file.type,'Content-Range':'bytes 0-'+(file.size-1)+'/'+file.size},body:file
  });
}

export async function restoreBackup(provider,file){
  if(file.size>maxBookPacket)throw Error('This backup exceeds 30 MB.');
  if(provider==='dropbox'){
    const data=await dropboxRequest(api=>api.filesDownload({path:file.id}));
    if(!data.fileBlob||data.fileBlob.size>maxBookPacket)throw Error('This backup could not be read.');
    return data.fileBlob.text();
  }
  const response=await googleRequest(fileApi+'/'+encodeURIComponent(file.id)+'?alt=media');
  const reader=response.body.getReader();
  const chunks=[];
  let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>maxBookPacket){
        await reader.cancel();
        throw Error('This backup exceeds 30 MB.');
      }
      chunks.push(value);
    }
    return new Blob(chunks).text();
  } finally {reader.releaseLock();}
}
