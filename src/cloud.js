import {Dropbox, DropboxAuth} from 'dropbox';
import {maxBookPacket} from '../dist/exchange.js';

const driveScope='https://www.googleapis.com/auth/drive.file';
const googleScopes=driveScope+' openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';
const dropboxCoreScopes=['files.metadata.read','files.content.read','files.content.write'];
const dropboxFullScopes=['account_info.read',...dropboxCoreScopes,'sharing.write'];

const defaults={
  google:process.env.BM_GOOGLE_CLIENT_ID||'',
  dropbox:process.env.BM_DROPBOX_APP_KEY||'',
  googleApiKey:process.env.BM_GOOGLE_API_KEY||'',
  googleAppId:process.env.BM_GOOGLE_APP_ID||''
};
let runtimeDefaults={google:'',dropbox:'',googleApiKey:'',googleAppId:''};

const settingsKey='bm-cloud-settings';
const pendingKey='bm-dropbox-oauth';
const queryStatePrefix='bmdb_';
const accounts=new Map();
const authListeners=new Set();
let gis, gapiPicker;

export const cloudSupported=()=>isSecureContext && /^https?:$/.test(location.protocol);

export function onAuthChange(listener){
  authListeners.add(listener);
  return ()=>authListeners.delete(listener);
}
function notifyAuth(){
  for(const listener of authListeners)listener();
}

export function setRuntimeCloudDefaults(values={}){
  runtimeDefaults={
    google:String(values.google||'').trim(),
    dropbox:String(values.dropbox||'').trim(),
    googleApiKey:String(values.googleApiKey||'').trim(),
    googleAppId:String(values.googleAppId||'').trim()
  };
}

export function getCloudSettings(){
  const env={
    google:runtimeDefaults.google||defaults.google,
    dropbox:runtimeDefaults.dropbox||defaults.dropbox,
    googleApiKey:runtimeDefaults.googleApiKey||defaults.googleApiKey,
    googleAppId:runtimeDefaults.googleAppId||defaults.googleAppId
  };
  try {
    const saved=JSON.parse(localStorage.getItem(settingsKey)||'{}');
    return {
      google:saved.google||env.google,
      dropbox:saved.dropbox||env.dropbox,
      googleApiKey:saved.googleApiKey||env.googleApiKey,
      googleAppId:saved.googleAppId||env.googleAppId
    };
  } catch {return env;}
}

export function setCloudSettings(settings){
  const clean={
    google:(settings.google||'').trim(),
    dropbox:(settings.dropbox||'').trim(),
    googleApiKey:(settings.googleApiKey||'').trim(),
    googleAppId:(settings.googleAppId||'').trim()
  };
  if(clean.google && !/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clean.google))throw Error('Enter a Google web client ID.');
  if(clean.dropbox && !/^[a-z0-9_-]{5,64}$/i.test(clean.dropbox))throw Error('Enter a Dropbox app key.');
  if(clean.googleApiKey && !/^AIza[0-9A-Za-z_-]{20,60}$/.test(clean.googleApiKey))throw Error('Enter a valid Google Picker API key.');
  if(clean.googleAppId && !/^\d{4,24}$/.test(clean.googleAppId))throw Error('Google App ID should be your numeric project number.');
  const before=getCloudSettings();
  for(const id of ['google','dropbox'])if(before[id]!==clean[id])accounts.delete(id);
  localStorage.setItem(settingsKey,JSON.stringify(clean));
  notifyAuth();
  return getCloudSettings();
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
  notifyAuth();
}

export function isConnected(provider){
  const session=accounts.get(provider);
  return Boolean(session && session.expires>Date.now()+5000);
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
  notifyAuth();
}

function accessToken(provider){
  if(!isConnected(provider))throw Error('Your session expired. Connect again to continue.');
  return accounts.get(provider).token;
}

async function fetchGoogleProfile(token){
  try {
    const res=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,permissionId,photoLink)',{
      redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token}
    });
    if(res.ok){
      const {user}=await res.json();
      if(user)return {
        id:user.emailAddress||user.permissionId||'google-user',
        email:user.emailAddress||'',
        name:user.displayName||user.emailAddress||'Google reader',
        permissionId:user.permissionId||'',
        photo:user.photoLink||''
      };
    }
  } catch {}
  return {id:'google-user',email:'',name:'Google reader',permissionId:'',photo:''};
}

export async function connectGoogle(clientId, hint){
  const oauth=window.google?.accounts?.oauth2;
  if(!oauth)throw Error('Google sign-in is still loading. Try again shortly.');
  const tokenResponse=await new Promise((resolve,reject)=>{
    const client=oauth.initTokenClient({
      client_id:clientId,scope:googleScopes,include_granted_scopes:false,
      error_callback:()=>reject(Error('Google sign-in was closed or blocked. Allow pop-ups and try again.')),
      callback:response=>{
        try {
          if(response.error || !oauth.hasGrantedAllScopes(response,driveScope))throw Error('Google Drive access was declined.');
          resolve(response);
        } catch(error){reject(error);}
      }
    });
    client.requestAccessToken({prompt:'select_account',...(hint?{hint}:{})});
  });
  const user=await fetchGoogleProfile(tokenResponse.access_token);
  saveAccount('google',tokenResponse.access_token,tokenResponse.expires_in,{user,scope:tokenResponse.scope||driveScope});
  return user;
}

const redirectUri=()=>new URL('./',location.href).href;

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
  const response=await fetch(url,{
    ...options,redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{...options.headers,Authorization:'Bearer '+accessToken('google')}
  });
  if(response.status===401)disconnect('google');
  if(!response.ok){
    const err=Error(response.status===401?'Your Google session expired. Connect again.':
      response.status===403?'Google Drive denied access for this account or file.':
      response.status===404?'This Google Drive file could not be opened directly by this account.':'Google Drive could not complete the request.');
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
  if(!googleApiKey)throw Error('Google Picker needs a public Google API key in Provider configuration.');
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
