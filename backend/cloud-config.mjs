export function publicCloudConfig(env=process.env){
  return {
    oauth:{
      google:env.BM_GOOGLE_CLIENT_ID?.trim()||'',
      dropbox:env.BM_DROPBOX_APP_KEY?.trim()||'',
      googleApiKey:env.BM_GOOGLE_API_KEY?.trim()||'',
      googleAppId:env.BM_GOOGLE_APP_ID?.trim()||''
    },
    library:Boolean(env.DATABASE_URL)
  };
}

export const json=(body,status=200)=>Response.json(body,{
  status,headers:{'Cache-Control':'no-store'}
});
