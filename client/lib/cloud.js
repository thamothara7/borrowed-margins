import {Dropbox, DropboxAuth} from 'dropbox';
import {maxBookPacket} from '../../shared/exchange.js';
import {MAX_STATE_SYNC_BYTES, STATE_SYNC_FILE, parseReaderSyncPayload} from '../../shared/reader-sync.js';

const driveScope='https://www.googleapis.com/auth/drive.file';
const googleScopes=driveScope+' openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';
const dropboxCoreScopes=['files.metadata.read','files.content.read','files.content.write'];
const dropboxFullScopes=['account_info.read',...dropboxCoreScopes,'sharing.write'];

let runtimeDefaults={google:'',dropbox:'',googleApiKey:'',googleAppId:''};
let serverLibrary=false;

const pendingKey='bm-dropbox-oauth';
const sessionKey='bm-oauth-sessions';
const queryStatePrefix='bmdb_';
const accounts=new Map();
const authListeners=new Set();
let gis, gapiPicker;

function storageAvailable(){
  if(typeof window==='undefined')return false;
  try { return typeof localStorage!=='undefined' && localStorage!==null; }
  catch { return false; }
}

function writeSessions(){
  if(!storageAvailable())return;
  try {
    const out={};
    const now=Date.now();
    for(const [provider,session] of accounts){
      if(session && session.expires>now+5000)out[provider]=session;
    }
    if(Object.keys(out).length)localStorage.setItem(sessionKey,JSON.stringify(out));
    else localStorage.removeItem(sessionKey);
  } catch {}
}

function readSessions({notify=false}={}){
  if(!storageAvailable())return;
  try {
    const raw=localStorage.getItem(sessionKey);
    const parsed=raw?JSON.parse(raw):null;
    const now=Date.now();
    const next=new Map();
    if(parsed && typeof parsed==='object'){
      for(const provider of ['google','dropbox']){
        const entry=parsed[provider];
        if(entry && typeof entry.token==='string' && entry.token &&
          Number.isFinite(entry.expires) && entry.expires>now+5000){
          next.set(provider,entry);
        }
      }
    }
    const changed=next.size!==accounts.size || [...next.entries()].some(([k,v])=>accounts.get(k)?.token!==v.token);
    accounts.clear();
    for(const [k,v] of next)accounts.set(k,v);
    if(parsed && next.size!==Object.keys(parsed).length)writeSessions();
    if(notify && changed)notifyAuth();
  } catch {
    try { localStorage.removeItem(sessionKey); } catch {}
  }
}

readSessions();
if(typeof window!=='undefined' && window.addEventListener){
  window.addEventListener('storage',event=>{
    if(event.key===sessionKey || event.key===null)readSessions({notify:true});
  });
}

export const cloudSupported=()=>isSecureContext && /^https?:$/.test(location.protocol);

export function onAuthChange(listener){
  authListeners.add(listener);
  return ()=>authListeners.delete(listener);
}
function notifyAuth(){
  for(const listener of authListeners)listener();
}

export function setRuntimeCloudDefaults(values={}, library=false){
  runtimeDefaults=Object.fromEntries(Object.keys(runtimeDefaults).map(key=>[key,String(values?.[key]||'').trim()]));
  serverLibrary=library;
}

export function getCloudSettings(){return runtimeDefaults;}
export function libraryEnabled(){return serverLibrary;}
export async function accountBackup(provider,{id,packet,method}={}){
  const httpMethod = method || (packet===undefined?'GET':'PUT');
  const response=await fetch('/api/library'+(id?'?id='+encodeURIComponent(id):''),{
    method:httpMethod,
    headers:{Authorization:'Bearer '+accessToken(provider),'X-BM-Provider':provider,
      ...(packet===undefined?{}:{'Content-Type':'application/json'})},
    body:packet,signal:AbortSignal.timeout(20000)
  });
  if(!response.ok){
    if(response.status===401)disconnect(provider);
    const body=await response.json().catch(()=>null);
    const wait=response.status===429?(body?.retryAfter||response.headers.get('Retry-After')):null;
    throw Error(wait?`Too many requests. Try again in ${wait}s.`:(body?.error||'Account backup failed.'));
  }
  return httpMethod==='GET'&&id?response.text():response.json();
}

async function fetchCapsulePage(provider, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const response = await fetch('/api/capsules' + suffix, {
    method: 'GET',
    headers: {Authorization: 'Bearer ' + accessToken(provider), 'X-BM-Provider': provider},
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    if (response.status === 401) disconnect(provider);
    const body = await response.json().catch(() => null);
    throw Error(body?.error || 'Could not sync capsules.');
  }
  return response.json();
}

export async function syncCapsules(provider, options = {}) {
  const singlePage = Boolean(
    options.ownCursor || options.inboxCursor || options.ownLimit || options.inboxLimit || options.scope
  );
  if (singlePage) return fetchCapsulePage(provider, options);

  const maxPages = 50;
  const own = [];
  const inbox = [];
  const ownIds = new Set();
  const inboxIds = new Set();
  const first = await fetchCapsulePage(provider);
  for (const item of first.own || []) {
    if (!ownIds.has(item.id)) { ownIds.add(item.id); own.push(item); }
  }
  for (const item of first.inbox || []) {
    if (!inboxIds.has(item.id)) { inboxIds.add(item.id); inbox.push(item); }
  }

  let ownCursor = first.ownNextCursor || null;
  let inboxCursor = first.inboxNextCursor || null;
  let pages = 1;
  while ((ownCursor || inboxCursor) && pages < maxPages) {
    const scope = ownCursor && inboxCursor ? 'all' : ownCursor ? 'own' : 'inbox';
    const next = await fetchCapsulePage(provider, {
      scope,
      ...(ownCursor ? {ownCursor} : {}),
      ...(inboxCursor ? {inboxCursor} : {})
    });
    pages++;
    if (scope !== 'inbox') {
      for (const item of next.own || []) {
        if (!ownIds.has(item.id)) { ownIds.add(item.id); own.push(item); }
      }
      ownCursor = next.ownNextCursor && next.ownNextCursor !== ownCursor ? next.ownNextCursor : null;
    }
    if (scope !== 'own') {
      for (const item of next.inbox || []) {
        if (!inboxIds.has(item.id)) { inboxIds.add(item.id); inbox.push(item); }
      }
      inboxCursor = next.inboxNextCursor && next.inboxNextCursor !== inboxCursor ? next.inboxNextCursor : null;
    }
  }
  return {own, inbox, truncated: Boolean(ownCursor || inboxCursor)};
}

export async function saveCloudCapsule(provider,{id,packet,recipientEmail,box,where,foundIn,foundOn}){
  const response=await fetch('/api/capsules?id='+encodeURIComponent(id),{
    method:'PUT',
    headers:{
      Authorization:'Bearer '+accessToken(provider),
      'X-BM-Provider':provider,
      'Content-Type':'application/json'
    },
    body:JSON.stringify({packet,recipientEmail,box,where,foundIn,foundOn}),
    signal:AbortSignal.timeout(20000)
  });
  if(!response.ok){
    if(response.status===401)disconnect(provider);
    const body=await response.json().catch(()=>null);
    throw Error(body?.error||'Could not save capsule to cloud.');
  }
  return response.json();
}

export async function listShareNotifications(provider){
  const response=await fetch('/api/shares?notifications=1',{
    method:'GET',
    headers:{Authorization:'Bearer '+accessToken(provider),'X-BM-Provider':provider},
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok){
    if(response.status===401)disconnect(provider);
    const body=await response.json().catch(()=>null);
    throw Error(body?.error||'Could not load notifications.');
  }
  const data=await response.json().catch(()=>({}));
  return Array.isArray(data.notifications)?data.notifications:[];
}

export async function dismissShareNotification(provider,id){
  const response=await fetch('/api/shares?notificationId='+encodeURIComponent(id),{
    method:'DELETE',
    headers:{Authorization:'Bearer '+accessToken(provider),'X-BM-Provider':provider},
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok && response.status!==404){
    if(response.status===401)disconnect(provider);
    const body=await response.json().catch(()=>null);
    throw Error(body?.error||'Could not dismiss notification.');
  }
}

export async function deleteCloudCapsule(provider,id){
  const response=await fetch('/api/capsules?id='+encodeURIComponent(id),{
    method:'DELETE',
    headers:{Authorization:'Bearer '+accessToken(provider),'X-BM-Provider':provider},
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok && response.status!==404){
    if(response.status===401)disconnect(provider);
    const body=await response.json().catch(()=>null);
    throw Error(body?.error||'Could not remove capsule from cloud.');
  }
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

function prepareGooglePicker(){
  if(window.google?.picker)return Promise.resolve();
  if(!gapiPicker)gapiPicker=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://apis.google.com/js/api.js';
    script.async=true;
    script.onload=()=>{
      if(!window.gapi?.load){gapiPicker=null;return reject(Error('Google Picker did not initialize.'));}
      window.gapi.load('picker',{callback:resolve,onerror:()=>{gapiPicker=null;reject(Error('Could not load Google Picker.'));}});
    };
    script.onerror=()=>{
      script.remove();
      gapiPicker=null;
      reject(Error('Could not load Google Picker script.'));
    };
    document.head.append(script);
  });
  return gapiPicker;
}

function saveAccount(provider,token,seconds,extras={}){
  const expires=Date.now()+Number(seconds)*1000;
  if(typeof token!=='string'||!token||!Number.isFinite(expires)||expires<=Date.now())throw Error('The provider did not issue a usable session.');
  accounts.set(provider,{token,expires,...extras});
  writeSessions();
  notifyAuth();
}

export function isConnected(provider){
  const session=accounts.get(provider);
  if(!session)return false;
  if(session.expires<=Date.now()+5000){
    accounts.delete(provider);
    writeSessions();
    return false;
  }
  return true;
}

export function getAccount(provider){
  if(!isConnected(provider))return null;
  return accounts.get(provider);
}

export function activeUser(){
  for(const provider of ['google','dropbox']){
    const session=getAccount(provider);
    if(session)return {provider,...(session.user||{id:provider+'-user',name:provider==='google'?'Google reader':'Dropbox reader'})};
  }
  return null;
}

export function disconnect(provider){
  accounts.delete(provider);
  stateFileIds.delete(provider);
  writeSessions();
  notifyAuth();
}

function accessToken(provider){
  if(!isConnected(provider))throw Error('Your session expired. Connect again to continue.');
  return accounts.get(provider).token;
}

async function fetchGoogleProfile(token){
  let profile={};
  try {
    const res=await fetch('https://www.googleapis.com/oauth2/v3/userinfo',{
      redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token}
    });
    if(res.ok){
      const data=await res.json();
      profile={
        id:data.email||data.sub||'',
        sub:data.sub||'',
        email:data.email||'',
        name:data.name||data.given_name||data.email||'',
        photo:data.picture||''
      };
    }
  } catch {}
  if(!profile.email||!profile.name){
    try {
      const res=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,permissionId,photoLink)',{
        redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token}
      });
      if(res.ok){
        const {user}=await res.json();
        if(user)profile={
          id:profile.id||user.emailAddress||user.permissionId||'',
          sub:profile.sub||'',
          email:profile.email||user.emailAddress||'',
          name:profile.name||user.displayName||user.emailAddress||'',
          permissionId:user.permissionId||'',
          photo:profile.photo||user.photoLink||''
        };
      }
    } catch {}
  }
  return {
    id:profile.id||'google-user',
    sub:profile.sub||'',
    email:profile.email||'',
    name:profile.name||'Google reader',
    permissionId:profile.permissionId||'',
    photo:profile.photo||''
  };
}

function scopeIncludesDrive(scope = '') {
  return typeof scope === 'string' && scope.split(/\s+/u).includes(driveScope);
}

export function hasGoogleDriveScope(session = getAccount('google')) {
  if (!session) return false;
  if (typeof session.hasDrive === 'boolean') return session.hasDrive;
  if (typeof session.scope === 'string') return scopeIncludesDrive(session.scope);
  return true;
}

export async function connectGoogle(clientId, hint, {requireDrive = false} = {}){
  const oauth=window.google?.accounts?.oauth2;
  if(!oauth)throw Error('Google sign-in is still loading. Try again shortly.');
  const tokenResponse=await new Promise((resolve,reject)=>{
    const client=oauth.initTokenClient({
      client_id:clientId,scope:googleScopes,include_granted_scopes:true,
      error_callback:err=>{
        if(err?.type==='popup_closed')return reject(Error('Google sign-in was closed before finishing.'));
        reject(Error('Google sign-in was blocked. Allow pop-ups and try again.'));
      },
      callback:response=>{
        try {
          if(response?.error==='access_denied')throw Error('Google sign-in was cancelled.');
          if(response?.error)throw Error(response.error_description||`Google sign-in failed (${response.error}).`);
          if(!response?.access_token)throw Error('Google did not return an access token. Please try again.');
          const hasDrive=(typeof oauth.hasGrantedAllScopes==='function' && oauth.hasGrantedAllScopes(response,driveScope))
            || scopeIncludesDrive(response.scope);
          if(requireDrive && !hasDrive){
            const err=Error('Google Drive permission wasn’t checked. Try again and tick the “Google Drive” checkbox.');
            err.code='DRIVE_SCOPE_REQUIRED';
            throw err;
          }
          resolve({...response,hasDrive});
        } catch(error){reject(error);}
      }
    });
    client.requestAccessToken({prompt:requireDrive && hint ? 'consent' : 'select_account',...(hint?{hint}:{})});
  });
  const user=await fetchGoogleProfile(tokenResponse.access_token);
  saveAccount('google',tokenResponse.access_token,tokenResponse.expires_in,{
    user,
    scope:typeof tokenResponse.scope==='string'?tokenResponse.scope:'',
    hasDrive:tokenResponse.hasDrive
  });
  return user;
}

const redirectUri=()=>location.origin+'/';

export async function connectDropbox(clientId,{basicOnly=false,returnHash=''}={}){
  const auth=new DropboxAuth({clientId});
  const state=queryStatePrefix+crypto.randomUUID();
  const returnTo=redirectUri();
  const scopes=basicOnly?dropboxCoreScopes:dropboxFullScopes;
  const target=await auth.getAuthenticationUrl(returnTo,state,'code','online',scopes,'none',true);
  sessionStorage.setItem(pendingKey,JSON.stringify({
    state,clientId,returnTo,verifier:auth.getCodeVerifier(),started:Date.now(),scopes,returnHash
  }));
  location.assign(target);
}

async function fetchDropboxProfile(token,accountId,grantedScopes){
  if(grantedScopes.includes('account_info.read')){
    try {
      const api=new Dropbox({accessToken:token,fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)})});
      const res=(await api.usersGetCurrentAccount()).result;
      return {
        id:res.email||res.account_id||accountId,
        email:res.email||'',
        name:res.name?.display_name||res.email||'Dropbox reader',
        accountId:res.account_id||accountId
      };
    } catch {}
  }
  return {id:accountId||'dropbox-user',email:'',name:'Dropbox reader',accountId:accountId||''};
}

export async function finishDropbox(){
  if(!cloudSupported())return null;
  const url=new URL(location.href);
  const state=url.searchParams.get('state');
  if(!state?.startsWith(queryStatePrefix))return null;
  const raw=sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const code=url.searchParams.get('code');
  const oauthError=url.searchParams.get('error');
  const oauthDesc=url.searchParams.get('error_description')||'';
  for(const param of ['code','state','error','error_description'])url.searchParams.delete(param);
  let pending;
  try {pending=JSON.parse(raw||'null');} catch {}
  const restoreHash=pending?.returnHash||url.hash||'';
  history.replaceState(null,'',url.pathname+url.search+restoreHash);
  if(!pending || state!==pending.state || pending.returnTo!==redirectUri() || Date.now()-pending.started>600_000)
    throw Error('This Dropbox sign-in expired. Start again from Sign in or Cloud storage.');
  if(oauthError==='invalid_redirect_uri'||/redirect_uri/i.test(oauthDesc)){
    throw Error(`Add "${redirectUri()}" to Redirect URIs in the Dropbox App Console and try again.`);
  }
  if(oauthError==='invalid_scope'||/scope/i.test(oauthDesc)){
    const err=Error('Enable account_info.read, files.metadata.read, files.content.read, files.content.write, and sharing.write in the Dropbox App Console Permissions tab, or connect with storage-only scopes.');
    err.code='DROPBOX_SCOPE';
    throw err;
  }
  if(!code)throw Error('Dropbox access was declined.');
  try {
    const response=await fetch('https://api.dropboxapi.com/oauth2/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      body:new URLSearchParams({grant_type:'authorization_code',code,client_id:pending.clientId,
        code_verifier:pending.verifier,redirect_uri:pending.returnTo})
    });
    if(!response.ok)throw Error('Dropbox did not accept the authorization code.');
    const result=await response.json();
    const grantedScopes=(result.scope||'').split(/\s+/u).filter(Boolean);
    const user=await fetchDropboxProfile(result.access_token,result.account_id,grantedScopes);
    saveAccount('dropbox',result.access_token,result.expires_in,{user,scopes:grantedScopes});
    return {provider:'dropbox',user,returnHash:restoreHash};
  } catch(error) {
    if(error.code)throw error;
    throw Error('Dropbox sign-in could not finish. Check the app key and registered redirect URL.');
  }
}

const fileApi='https://www.googleapis.com/drive/v3/files';
const uploadApi='https://www.googleapis.com/upload/drive/v3/files';

async function googleRequest(url, options={}){
  if(!hasGoogleDriveScope()){
    const err=Error('Google Drive permission wasn’t checked. Enable Google Drive access and tick the “Google Drive” checkbox.');
    err.code='DRIVE_SCOPE_REQUIRED';
    throw err;
  }
  const response=await fetch(url,{
    ...options,redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{...options.headers,Authorization:'Bearer '+accessToken('google')}
  });
  if(response.status===401)disconnect('google');
  if(!response.ok){
    let message='';
    if(response.status===401){
      message='Your Google session expired. Sign in again.';
    } else if(response.status===403){
      const payload=await response.json().catch(()=>null);
      const reason=payload?.error?.errors?.[0]?.reason||'';
      const detail=typeof payload?.error?.message==='string'?payload.error.message:'';
      if(reason==='accessNotConfigured'||/has not been used in project|API is disabled/i.test(detail)){
        message='Google Drive API is disabled in your Google Cloud project. Enable it in APIs & Services → Library, wait a minute, and try again.';
      } else if(reason==='insufficientPermissions'||/insufficient.*permission|insufficient.*scope/i.test(detail)){
        message='Google Drive permission was not granted. Sign out, sign in again, and allow Google Drive access.';
      } else if(reason==='storageQuotaExceeded'){
        message='Your Google Drive storage is full.';
      } else if(reason==='rateLimitExceeded'||reason==='userRateLimitExceeded'){
        message='Google Drive rate limit reached. Wait a moment and try again.';
      } else {
        message=detail ? `Google Drive error: ${detail.slice(0,180)}` : 'Google Drive denied access for this account or file.';
      }
    } else if(response.status===404){
      message='This Google Drive file could not be opened directly by this account.';
    } else {
      message='Google Drive could not complete the request.';
    }
    const err=Error(message);
    err.status=response.status;
    throw err;
  }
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
    const summary=error?.error?.error_summary||'';
    if(/missing_scope/i.test(summary)){
      const err=Error('Enable sharing.write in Dropbox App Console Permissions and reconnect to share links.');
      err.code='MISSING_SCOPE';
      throw err;
    }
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

async function uploadGoogleFile(name, raw, appProperties){
  const file=new Blob([raw],{type:'application/json'});
  const meta=JSON.stringify({name,mimeType:'application/json',appProperties});
  if(file.size<=5_000_000){
    const boundary='bm-'+crypto.randomUUID();
    const body=new Blob([
      '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+'\r\n',
      '--'+boundary+'\r\nContent-Type: application/json\r\n\r\n',file,'\r\n--'+boundary+'--'
    ]);
    const res=await googleRequest(uploadApi+'?uploadType=multipart&fields=id,name,webViewLink',{
      method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
    });
    return res.json();
  }
  const session=await googleRequest(uploadApi+'?uploadType=resumable&fields=id,name,webViewLink',{
    method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':file.type,
      'X-Upload-Content-Length':String(file.size)},body:meta
  });
  const location=session.headers.get('Location');
  if(!location)throw Error('Google Drive did not return an upload address.');
  const path=new URL(location,uploadApi);
  if(path.origin!==new URL(uploadApi).origin||path.pathname!==new URL(uploadApi).pathname)
    throw Error('Google Drive returned an unexpected upload address.');
  const res=await googleRequest(path,{
    method:'PUT',headers:{'Content-Type':'application/json','Content-Range':'bytes 0-'+(file.size-1)+'/'+file.size},body:file
  });
  return res.json();
}

export async function saveBackup(provider, name, raw){
  if(provider==='dropbox'){
    const file=new Blob([raw],{type:'application/json'});
    return dropboxRequest(api=>api.filesUpload({
      path:'/'+name,contents:file,mode:{'.tag':'add'},autorename:true
    }));
  }
  return uploadGoogleFile(name,raw,{bm:'backup'});
}

async function readStreamBounded(response){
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

export async function restoreBackup(provider,file){
  if(file.size>maxBookPacket)throw Error('This backup exceeds 30 MB.');
  if(provider==='dropbox'){
    const data=await dropboxRequest(api=>api.filesDownload({path:file.id}));
    if(!data.fileBlob||data.fileBlob.size>maxBookPacket)throw Error('This backup could not be read.');
    return data.fileBlob.text();
  }
  const response=await googleRequest(fileApi+'/'+encodeURIComponent(file.id)+'?alt=media');
  return readStreamBounded(response);
}

const stateFileIds=new Map();

export function canSyncReaderState(provider){
  if(!provider || !isConnected(provider))return false;
  if(serverLibrary)return true;
  if(provider==='google')return hasGoogleDriveScope();
  return provider==='dropbox';
}

async function findGoogleStateFileMeta(){
  const cached=stateFileIds.get('google');
  if(cached){
    try{
      const res=await googleRequest(fileApi+'/'+encodeURIComponent(cached)+'?fields=id,headRevisionId,trashed');
      const meta=await res.json();
      if(meta?.id && !meta.trashed)return {id:meta.id,rev:meta.headRevisionId||''};
    }catch{
      stateFileIds.delete('google');
    }
  }
  const params=new URLSearchParams({
    q:"trashed = false and appProperties has { key='bm' and value='state' }",
    fields:'files(id,headRevisionId,modifiedTime)',pageSize:'5',orderBy:'modifiedTime desc'
  });
  const json=await (await googleRequest(fileApi+'?'+params)).json();
  const found=json.files?.[0];
  if(found?.id){
    stateFileIds.set('google',found.id);
    return {id:found.id,rev:found.headRevisionId||''};
  }
  return null;
}

export async function loadCloudReaderStateWithMeta(provider){
  if(!canSyncReaderState(provider))return null;
  if(serverLibrary){
    const response=await fetch('/api/library?readerState=1',{
      method:'GET',
      headers:{Authorization:'Bearer '+accessToken(provider),'X-BM-Provider':provider},
      signal:AbortSignal.timeout(15000)
    });
    if(!response.ok){
      if(response.status===401)disconnect(provider);
      const body=await response.json().catch(()=>null);
      throw Error(body?.error||'Could not load synced streaks.');
    }
    const data=await response.json().catch(()=>null);
    if(!data?.payload)return null;
    const payload=parseReaderSyncPayload(JSON.stringify(data.payload));
    return payload?{payload,rev:String(data.syncVersion??payload.syncVersion??0)}:null;
  }
  if(provider==='dropbox'){
    try{
      const data=await dropboxRequest(api=>api.filesDownload({path:'/'+STATE_SYNC_FILE}));
      if(!data.fileBlob||data.fileBlob.size>MAX_STATE_SYNC_BYTES)return null;
      const payload=parseReaderSyncPayload(await data.fileBlob.text());
      return payload?{payload,rev:data.rev||''}:null;
    }catch(err){
      if(err?.status===409 || /not_found/i.test(String(err?.message||'')))return null;
      throw err;
    }
  }
  const meta=await findGoogleStateFileMeta();
  if(!meta?.id)return null;
  const response=await googleRequest(fileApi+'/'+encodeURIComponent(meta.id)+'?alt=media');
  const text=await response.text();
  const payload=parseReaderSyncPayload(text);
  return payload?{payload,rev:meta.rev}:null;
}

export async function loadCloudReaderState(provider){
  const loaded=await loadCloudReaderStateWithMeta(provider);
  return loaded?.payload||null;
}

export async function saveCloudReaderState(provider,payload,{expectedRev=''}={}){
  if(!canSyncReaderState(provider)||!payload)return {ok:false,conflict:false,rev:''};
  const raw=JSON.stringify(payload);
  if(raw.length>MAX_STATE_SYNC_BYTES)return {ok:false,conflict:false,rev:''};
  if(serverLibrary){
    const response=await fetch('/api/library?readerState=1',{
      method:'PUT',
      headers:{
        Authorization:'Bearer '+accessToken(provider),
        'X-BM-Provider':provider,
        'Content-Type':'application/json',
        ...(expectedRev!==''&&expectedRev!==null&&expectedRev!==undefined?{'X-BM-Expected-Version':String(expectedRev)}:{})
      },
      body:raw,
      signal:AbortSignal.timeout(15000)
    });
    if(response.status===409)return {ok:false,conflict:true,rev:''};
    if(!response.ok){
      if(response.status===401)disconnect(provider);
      return {ok:false,conflict:false,rev:''};
    }
    const data=await response.json().catch(()=>null);
    return {ok:true,conflict:false,rev:String(data?.syncVersion??payload.syncVersion??0)};
  }
  if(provider==='dropbox'){
    const file=new Blob([raw],{type:'application/json'});
    // When expectedRev is known, Dropbox enforces atomic CAS via mode:'update'.
    const mode=expectedRev ? {'.tag':'update',update:expectedRev} : {'.tag':'overwrite'};
    try{
      const res=await dropboxRequest(api=>api.filesUpload({
        path:'/'+STATE_SYNC_FILE,contents:file,mode,mute:true
      }));
      return {ok:true,conflict:false,rev:res?.rev||''};
    }catch(err){
      if(err?.status===409 || /conflict|wrong_revision/i.test(String(err?.message||''))){
        return {ok:false,conflict:true,rev:''};
      }
      throw err;
    }
  }
  const existing=await findGoogleStateFileMeta();
  if(existing?.id){
    // Google Drive v3 does not enforce atomic If-Match on media PATCH; re-check headRevisionId
    // to shrink concurrent-write races and trigger a clean re-merge when another device wrote first.
    if(expectedRev && existing.rev && existing.rev!==expectedRev){
      return {ok:false,conflict:true,rev:existing.rev};
    }
    try{
      const res=await googleRequest(uploadApi+'/'+encodeURIComponent(existing.id)+'?uploadType=media&fields=id,headRevisionId',{
        method:'PATCH',
        headers:{'Content-Type':'application/json'},
        body:raw
      });
      const updated=await res.json().catch(()=>null);
      return {ok:true,conflict:false,rev:updated?.headRevisionId||''};
    }catch(err){
      stateFileIds.delete('google');
      if(!/404|not found/i.test(String(err?.message||'')))throw err;
    }
  }
  const created=await uploadGoogleFile(STATE_SYNC_FILE,raw,{bm:'state'});
  if(created?.id)stateFileIds.set('google',created.id);
  return {ok:true,conflict:false,rev:''};
}

export async function runReaderStateSync({loadRemote,saveRemote,getLocal,onMerged,merge,nextVersion,maxRetries=3}){
  for(let attempt=0;attempt<maxRetries;attempt++){
    const remote=await loadRemote();
    const local=getLocal();
    if(!remote){
      const payload=nextVersion(local,0);
      const saved=await saveRemote(payload,'');
      if(saved?.ok)return {status:'created',syncVersion:payload.syncVersion};
      if(!saved?.conflict)return {status:'failed'};
      continue;
    }
    const merged=merge(local,remote.payload);
    if(merged.changed)await onMerged(merged.nextState);
    if(!merged.shouldPush)return {status:merged.changed?'pulled':'clean',conflicts:merged.conflicts||0};
    const payload=nextVersion(merged.nextState,merged.baseVersion);
    const saved=await saveRemote(payload,remote.rev||'');
    if(saved?.ok)return {status:'pushed',syncVersion:payload.syncVersion,conflicts:merged.conflicts||0};
    if(!saved?.conflict)return {status:'failed'};
  }
  return {status:'conflict'};
}

export function buildShareHash({kind,fileId,url,name,title,from,fromName,to}){
  const params=new URLSearchParams();
  params.set('kind',kind);
  if(fileId)params.set('file',fileId);
  if(url)params.set('url',url);
  if(name)params.set('name',name.slice(0,100));
  if(title)params.set('title',title.slice(0,120));
  if(from)params.set('from',from.slice(0,120));
  if(fromName)params.set('fromName',fromName.slice(0,80));
  if(to)params.set('to',to.slice(0,120));
  return '#share='+params.toString();
}

export function parseShareHash(hash){
  if(!hash?.startsWith('#share='))return null;
  const params=new URLSearchParams(hash.slice('#share='.length));
  const kind=params.get('kind');
  const from=(params.get('from')||'').trim();
  const fromName=(params.get('fromName')||'').trim();
  const to=(params.get('to')||'').trim();
  const name=(params.get('name')||'').trim();
  const title=(params.get('title')||'').trim();
  if(kind==='google'){
    const fileId=(params.get('file')||'').trim();
    if(!/^[A-Za-z0-9_-]{8,120}$/.test(fileId))return null;
    return {kind,fileId,name,title,from,fromName,to};
  }
  if(kind==='dropbox'){
    const rawUrl=(params.get('url')||'').trim();
    let parsed;
    try {parsed=new URL(rawUrl);} catch {return null;}
    if(parsed.protocol!=='https:' || !(parsed.hostname==='www.dropbox.com' || parsed.hostname.endsWith('.dropbox.com') || parsed.hostname==='dl.dropboxusercontent.com'))return null;
    return {kind,url:parsed.href,name,title,from,fromName,to};
  }
  return null;
}

export async function shareViaGoogle({fileName,title,raw,sender,receiverEmail='',sendEmail=true}){
  const uploaded=await uploadGoogleFile(fileName,raw,{
    bm:'share',
    bmFrom:(sender?.id||'').slice(0,100),
    ...(receiverEmail?{bmTo:receiverEmail.slice(0,100)}:{})
  });
  const permission=receiverEmail
    ? {role:'reader',type:'user',emailAddress:receiverEmail}
    : {role:'reader',type:'anyone'};
  const notify=Boolean(receiverEmail && sendEmail);
  await googleRequest(
    `${fileApi}/${encodeURIComponent(uploaded.id)}/permissions?sendNotificationEmail=${notify}&fields=id,role,type,emailAddress`,
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(permission)}
  );
  const hash=buildShareHash({
    kind:'google',
    fileId:uploaded.id,
    name:fileName,
    title,
    from:sender?.id||'',
    fromName:sender?.name||'',
    to:receiverEmail
  });
  return {
    fileId:uploaded.id,
    driveUrl:`https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`,
    url:redirectUri()+hash
  };
}

export async function shareViaDropbox({fileName,title,raw,sender,receiverEmail=''}){
  const file=new Blob([raw],{type:'application/json'});
  const uploaded=await dropboxRequest(api=>api.filesUpload({
    path:'/Shared/'+fileName,contents:file,mode:{'.tag':'add'},autorename:true
  }));
  if(receiverEmail){
    try {
      await dropboxRequest(api=>api.sharingAddFileMember({
        file:uploaded.id,
        members:[{'.tag':'email',email:receiverEmail}],
        access_level:{'.tag':'viewer'},
        quiet:false
      }));
    } catch {}
  }
  let sharedUrl='';
  try {
    const linkData=await dropboxRequest(api=>api.sharingCreateSharedLinkWithSettings({
      path:uploaded.path_lower,
      settings:{requested_visibility:{'.tag':'public'}}
    }));
    sharedUrl=linkData.url;
  } catch(error){
    if(error.code)throw error;
    const listed=await dropboxRequest(api=>api.sharingListSharedLinks({path:uploaded.path_lower,direct_only:true}));
    sharedUrl=listed.links?.[0]?.url||'';
  }
  if(!sharedUrl)throw Error('Dropbox did not return a shared link. Check sharing.write permission.');
  const hash=buildShareHash({
    kind:'dropbox',
    url:sharedUrl,
    name:fileName,
    title,
    from:sender?.id||'',
    fromName:sender?.name||'',
    to:receiverEmail
  });
  return {
    externalUrl:sharedUrl,
    url:redirectUri()+hash
  };
}

export async function downloadGoogleShare(fileId){
  try {
    const response=await googleRequest(fileApi+'/'+encodeURIComponent(fileId)+'?alt=media');
    return readStreamBounded(response);
  } catch(error){
    if(error.status===403||error.status===404){
      const err=Error('Google Drive requires you to select this shared file once in Google Picker or open it in Drive.');
      err.code='PICKER_REQUIRED';
      throw err;
    }
    throw error;
  }
}

export async function pickGoogleSharedFile(fileName){
  const {googleApiKey,googleAppId}=getCloudSettings();
  if(!googleApiKey)throw Error('Google Picker is unavailable for this deployment.');
  const token=accessToken('google');
  await prepareGooglePicker();
  const pickerLib=window.google.picker;
  return new Promise((resolve,reject)=>{
    const sharedView=new pickerLib.DocsView(pickerLib.ViewId.DOCS);
    if(fileName)sharedView.setQuery(fileName);
    const builder=new pickerLib.PickerBuilder()
      .setOAuthToken(token)
      .setDeveloperKey(googleApiKey)
      .addView(sharedView)
      .setCallback(data=>{
        const action=data[pickerLib.Response.ACTION];
        if(action===pickerLib.Action.CANCEL)return reject(Error('File selection cancelled.'));
        if(action===pickerLib.Action.PICKED){
          const doc=data[pickerLib.Response.DOCUMENTS]?.[0];
          if(!doc?.id)return reject(Error('No file selected.'));
          downloadGoogleShare(doc.id).then(resolve,reject);
        }
      });
    if(googleAppId)builder.setAppId(googleAppId);
    builder.build().setVisible(true);
  });
}

export async function downloadDropboxShare(sharedUrl){
  const data=await dropboxRequest(api=>api.sharingGetSharedLinkFile({url:sharedUrl}));
  if(!data.fileBlob||data.fileBlob.size>maxBookPacket)throw Error('This shared book could not be read.');
  return data.fileBlob.text();
}
