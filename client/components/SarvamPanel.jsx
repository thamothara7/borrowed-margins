import React, {useState} from 'react';
import {themes} from '../../shared/stories.js';

const models=[['saaras','Saaras'],['105b','Sarvam 105B']];
export function SarvamPanel({configured}){
  const [results,setResults]=useState({});
  function setResult(id,result){setResults(current=>({...current,[id]:result}));}
  async function check(id){
    setResult(id,{pending:true});
    try{
      const response=await fetch('/api/sarvam/check/'+id,{
        method:'POST',headers:{'X-BM-Request':'1'},signal:AbortSignal.timeout(22000)
      });
      const result=await response.json();
      if(!response.ok)throw Error(result.error);
      setResult(id,result);
    }catch(error){setResult(id,{error:error.message});}
  }
  return <>
    <p>{configured?'Test each model with a built-in sample.':'Sarvam AI is unavailable on this server.'}</p>
    <div className="sarvam-models">{models.map(([id,label])=>{
      const state=results[id];
      return <section key={id}>
        <h3>{label}</h3>
        <button className="outline" disabled={!configured||state?.pending} onClick={()=>check(id)}>
          {state?.pending?'Checking…':'Test '+label}
        </button>
        {state?.error&&<p className="error" role="alert">{state.error}</p>}
        {state?.transcript&&<p role="status"><b>Connected.</b> {state.transcript}</p>}
        {state?.match&&<p role="status"><b>Connected.</b> {themes[state.match.theme]}<br/>“{state.match.quote}”</p>}
      </section>;
    })}</div>
  </>;
}
