export function publicCloudConfig(env=process.env){
  return {
    oauth:{
      google:env.BM_GOOGLE_CLIENT_ID?.trim()||'',
      dropbox:env.BM_DROPBOX_APP_KEY?.trim()||'',
      googleApiKey:env.BM_GOOGLE_API_KEY?.trim()||'',
      googleAppId:env.BM_GOOGLE_APP_ID?.trim()||''
    },
    library:Boolean(env.DATABASE_URL?.trim()),
    cache:env.REDIS_URL?.trim()?'redis':'memory',
    relay:Boolean(env.RELAY_URL?.trim() && env.READER_ORIGIN?.trim()),
    ai:Boolean(env.SARVAM_API_KEY?.trim())
  };
}

export const json=(body,status=200)=>Response.json(body,{
  status,headers:{'Cache-Control':'no-store'}
});
