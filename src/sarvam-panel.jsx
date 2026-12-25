import React, {useState} from 'react';
import {themes} from '../dist/stories.js';

const models=[
  {id:'saaras', title:'Saaras', description:'Transcribes a short synthetic voice sample.'},
  {id:'105b', title:'Sarvam 105B', description:'Suggests a theme for a fictional scene.'}
];

export function SarvamPanel({configured}){
  const [results,setResults]=useState({});
  async function check(model){
    setResults(current=>({...current,[model.id]:{pending:true}}));
    try {
      const response=await fetch('/api/sarvam/check/'+model.id,{
        method:'POST',headers:{'X-BM-Request':'1'},signal:AbortSignal.timeout(22000)
      });
      const result=await response.json();
      if(!response.ok)throw Error(result.error);
      setResults(current=>({...current,[model.id]:result}));
    } catch(error){
      const message=error.name==='TimeoutError'?'The check timed out. Try again.':error.message;
      setResults(current=>({...current,[model.id]:{error:message}}));
    }
  }
  return <>
    <p>{configured?'The local server has a Sarvam key. Run a sample check for each model to verify access.':
      'Add your Sarvam API key to the project’s .env file and restart the local reader.'}</p>
    {configured && <small>Checks send the built-in samples to Sarvam and use API credits.</small>}
    <div className="sarvam-models">
      {models.map(model=>{
        const result=results[model.id];
        return <section key={model.id} aria-labelledby={'sarvam-'+model.id}>
          <h3 id={'sarvam-'+model.id}>{model.title}</h3>
          <small>{model.description}</small>
          <button type="button" className="outline" disabled={!configured||result?.pending} onClick={()=>check(model)}>
            {result?.pending?'Checking…':'Test '+model.title}
          </button>
          {result?.error && <p className="error" role="alert">{result.error}</p>}
          {result?.transcript && <p role="status"><strong>Connected.</strong> {result.transcript}</p>}
          {result?.match && <p role="status"><strong>Connected.</strong> {themes[result.match.theme]}<br/>“{result.match.quote}”</p>}
        </section>;
      })}
    </div>
  </>;
}
