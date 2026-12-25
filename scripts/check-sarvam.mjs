// Exercise both models through the running author reader and its configured key.
const origin = process.argv[2] || 'http://localhost:4180';
const getStatus=async()=>{
  const response=await fetch(origin+'/api/status',{signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error('Open the local author reader first.');
  return response.json();
};

try {
  const status=await getStatus();
  if(!status.available)throw Error('The author server has no Sarvam key. Set it in .env and restart.');
  const checks=[['saaras','Saaras','transcript'],['105b','Sarvam 105B','match']];
  await Promise.all(checks.map(async ([id,label,field])=>{
    try {
      const response=await fetch(origin+'/api/sarvam/check/'+id,{
        method:'POST',headers:{Origin:origin,'X-BM-Request':'1'},signal:AbortSignal.timeout(22000)
      });
      const result=await response.json();
      if(!response.ok || !result[field])throw Error(result.error || 'No usable result.');
      console.log(label+': connected');
    } catch(error) {
      console.error(label+': '+error.message);
      process.exitCode=1;
    }
  }));
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
