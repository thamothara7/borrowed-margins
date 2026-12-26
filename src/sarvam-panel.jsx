import React, {useState} from 'react';
import {themes} from '../dist/stories.js';
import {
  defaultRates, estimateBookBatchCost, formatInr, normalizeRates
} from './costing.js';

const models=[
  {id:'saaras', title:'Saaras v4 (STT)', description:'Transcribes the 4-second synthetic voice sample (~₹0.03).'},
  {id:'105b', title:'Sarvam 105B', description:'Suggests a scene theme from ~180 tokens (~₹0.003).'}
];

export function SarvamPanel({configured, usage: initialUsage, books, onRecordUsage, onUpdateUsage, onResetUsage}){
  const [usage,setUsage]=useState(initialUsage);
  const [results,setResults]=useState({});
  const [rates,setRates]=useState(()=>initialUsage?.rates || defaultRates);
  const [budget,setBudget]=useState(()=>String(initialUsage?.budgetInr ?? defaultRates.defaultBudgetInr));
  const [simBookId,setSimBookId]=useState(books?.[0]?.id || '');
  const [simClips,setSimClips]=useState('5');
  const [simClipSec,setSimClipSec]=useState('15');
  const [simScenes,setSimScenes]=useState(()=>String(books?.[0]?.scenes?.length || 12));
  const [savedNotice,setSavedNotice]=useState('');

  const selectedBook=books?.find(b=>b.id===simBookId);
  const simTotalChars=selectedBook
    ? selectedBook.scenes.reduce((sum,s)=>sum+s.join('\n\n').length,0)
    : Number(simScenes || 0) * 650;
  const batchEstimate=estimateBookBatchCost({
    scenesCount:selectedBook ? selectedBook.scenes.length : Number(simScenes || 0),
    totalChars:simTotalChars,
    voiceNotesCount:Number(simClips || 0),
    avgClipSeconds:Number(simClipSec || 0)
  },rates);

  const totalSpent=usage?.totalInr || 0;
  const budgetCap=Number(usage?.budgetInr ?? defaultRates.defaultBudgetInr);
  const remaining=Math.max(0,budgetCap - totalSpent);
  const pct=budgetCap > 0 ? Math.min(100, (totalSpent / budgetCap) * 100) : 0;

  async function check(model){
    setResults(current=>({...current,[model.id]:{pending:true}}));
    try {
      const response=await fetch('/api/sarvam/check/'+model.id,{
        method:'POST',headers:{'X-BM-Request':'1'},signal:AbortSignal.timeout(22000)
      });
      const result=await response.json();
      if(!response.ok)throw Error(result.error);
      if(result.costing && onRecordUsage)setUsage(onRecordUsage(result.costing));
      setResults(current=>({...current,[model.id]:result}));
    } catch(error){
      const message=error.name==='TimeoutError'?'The check timed out. Try again.':error.message;
      setResults(current=>({...current,[model.id]:{error:message}}));
    }
  }

  function savePricing(event){
    event.preventDefault();
    const cleanRates=normalizeRates(rates);
    const cleanBudget=Math.max(0, Number(budget) || 0);
    setRates(cleanRates);
    setBudget(String(cleanBudget));
    if(onUpdateUsage)setUsage(onUpdateUsage({rates:cleanRates,budgetInr:cleanBudget}));
    setSavedNotice('Pricing rates & session budget saved.');
  }

  return <div className="sarvam-panel">
    <section className="cost-summary" aria-label="Usage and budget summary">
      <div className="between">
        <div>
          <small className="muted">Tracked Sarvam spend</small>
          <strong className="cost-figure">{formatInr(totalSpent)}</strong>
        </div>
        <div className="cost-right">
          <small className="muted">Budget remaining</small>
          <strong>{formatInr(remaining)} / {formatInr(budgetCap)}</strong>
        </div>
      </div>
      <div className="meter cost-meter" aria-hidden="true"><div style={{width:`${pct}%`}}/></div>
      <div className="cost-metrics">
        <span><b>Saaras</b>: {usage?.saarasCalls || 0} calls · {(usage?.saarasSeconds || 0).toFixed(1)}s</span>
        <span><b>105B</b>: {usage?.llmCalls || 0} calls · {(usage?.llmInputTokens || 0) + (usage?.llmOutputTokens || 0)} tok</span>
      </div>
      {totalSpent > budgetCap && budgetCap > 0 && <p className="error" role="alert">Session spending has exceeded your budget limit.</p>}
    </section>

    {configured ? <details open>
      <summary>Live model checks</summary>
      <small>Checks send the built-in samples to Sarvam and log actual usage to your ledger.</small>
      <div className="sarvam-models">
        {models.map(model=>{
          const result=results[model.id];
          return <section key={model.id} aria-labelledby={'sarvam-'+model.id}>
            <h3 id={'sarvam-'+model.id}>{model.title}</h3>
            <small>{model.description}</small>
            <button type="button" className="outline" disabled={result?.pending} onClick={()=>check(model)}>
              {result?.pending?'Checking…':'Test '+model.title}
            </button>
            {result?.error && <p className="error" role="alert">{result.error}</p>}
            {result?.transcript && <p role="status"><strong>Connected.</strong> {result.transcript} {result.costing && <small>({formatInr(result.costing.estimatedInr)})</small>}</p>}
            {result?.match && <p role="status"><strong>Connected.</strong> {themes[result.match.theme]}<br/>“{result.match.quote}” {result.costing && <small>({formatInr(result.costing.estimatedInr)})</small>}</p>}
          </section>;
        })}
      </div>
    </details> : <p className="muted">Static/offline preview mode. Add <code>SARVAM_API_KEY</code> to <code>.env</code> and run locally for live AI calls. You can use the cost estimator below anytime.</p>}

    <details open={!configured || undefined}>
      <summary>Book &amp; voice batch cost estimator</summary>
      <small>Estimate Sarvam AI costs before processing a book or recording session.</small>
      {books?.length > 0 && <>
        <label htmlFor="cost-book">Book to analyze</label>
        <select id="cost-book" value={simBookId} onChange={e=>setSimBookId(e.target.value)}>
          {books.map(b=><option key={b.id} value={b.id}>{b.title} ({b.scenes.length} scenes)</option>)}
          <option value="">Custom scene count…</option>
        </select>
      </>}
      {!selectedBook && <>
        <label htmlFor="cost-scenes">Scenes to classify (105B)</label>
        <input id="cost-scenes" type="number" min="0" max="15000" value={simScenes} onChange={e=>setSimScenes(e.target.value)}/>
      </>}
      <div className="cost-grid">
        <div>
          <label htmlFor="cost-clips">Voice clips (Saaras)</label>
          <input id="cost-clips" type="number" min="0" max="500" value={simClips} onChange={e=>setSimClips(e.target.value)}/>
        </div>
        <div>
          <label htmlFor="cost-seconds">Avg seconds / clip</label>
          <input id="cost-seconds" type="number" min="1" max="30" value={simClipSec} onChange={e=>setSimClipSec(e.target.value)}/>
        </div>
      </div>
      <div className="cost-breakdown">
        <div><span>Sarvam 105B ({batchEstimate.scenes} scenes, ~{batchEstimate.inputTokens.toLocaleString()} in / {batchEstimate.outputTokens.toLocaleString()} out tok)</span><b>{formatInr(batchEstimate.llmInr)}</b></div>
        <div><span>Saaras v4 ({batchEstimate.audioSeconds}s audio)</span><b>{formatInr(batchEstimate.saarasInr)}</b></div>
        <div className="cost-total"><span>Total estimated cost</span><b>{formatInr(batchEstimate.totalInr)}</b></div>
      </div>
    </details>

    <details>
      <summary>Rates &amp; budget settings</summary>
      <form onSubmit={savePricing}>
        <label htmlFor="rate-budget">Session budget cap (₹ INR)</label>
        <input id="rate-budget" type="number" step="0.5" min="0" value={budget} onChange={e=>setBudget(e.target.value)}/>
        <label htmlFor="rate-saaras">Saaras v4 rate (₹ / minute)</label>
        <input id="rate-saaras" type="number" step="0.01" min="0" value={rates.saarasPerMinuteInr} onChange={e=>setRates({...rates,saarasPerMinuteInr:e.target.value})}/>
        <div className="cost-grid">
          <div>
            <label htmlFor="rate-llm-in">105B input (₹ / 1M tok)</label>
            <input id="rate-llm-in" type="number" step="0.1" min="0" value={rates.llmInputPerMillionInr} onChange={e=>setRates({...rates,llmInputPerMillionInr:e.target.value})}/>
          </div>
          <div>
            <label htmlFor="rate-llm-out">105B output (₹ / 1M tok)</label>
            <input id="rate-llm-out" type="number" step="0.1" min="0" value={rates.llmOutputPerMillionInr} onChange={e=>setRates({...rates,llmOutputPerMillionInr:e.target.value})}/>
          </div>
        </div>
        <div className="row full">
          <button type="submit" className="outline fill">Save rates</button>
          <button type="button" className="danger" onClick={()=>{
            if(onResetUsage)setUsage(onResetUsage());
            setRates(defaultRates);
            setBudget(String(defaultRates.defaultBudgetInr));
            setSavedNotice('Usage ledger cleared.');
          }}>Reset usage</button>
        </div>
        {savedNotice && <p role="status" className="suggestion">{savedNotice}</p>}
      </form>
    </details>

    {usage?.history?.length > 0 && <details>
      <summary>Recent metered calls ({usage.history.length})</summary>
      <ul className="backup-list">
        {usage.history.slice(-8).toReversed().map((entry, idx) => <li key={idx}>
          <span><b>{entry.model}</b><small>{entry.detail}</small></span>
          <b>{formatInr(entry.estimatedInr)}</b>
        </li>)}
      </ul>
    </details>}
  </div>;
}
