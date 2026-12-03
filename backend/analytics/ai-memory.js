'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {AppError}=require('../logic/errors');

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const vectorVersion='local-stat-text-v1';
function numericVector(context){
  const value=id=>context.facts?.[id]?.value;
  const feature=[value('aboveRate'),value('eventRate'),...[0,1,2,3].map(i=>value('referenceDeviation'+i)),...[0,1,2,3].map(i=>value('angleVariation'+i)),value('averageSessionMs')/60000];
  // Value bins keep absence separate from an observed zero; no remote embeddings.
  const out=Array(96).fill(0);feature.forEach((v,i)=>{out[i*6+(Number.isFinite(v)?1+Math.min(4,Math.floor(Math.abs(v)/([100,20,...Array(8).fill(40),120][i]||100)*5)):0)]=1;});
  for(const word of (context.charts||[]).map(chart=>chart.id).join(' ').match(/[\p{L}\p{N}]+/gu)||[]){const hash=createHash('sha256').update(word).digest();out[66+hash.readUInt16BE(0)%30]+=0.5;}
  const length=Math.hypot(...out);return out.map(x=>length?x/length:0);
}
const cosine=(a,b)=>a.length===b.length?a.reduce((sum,x,i)=>sum+x*b[i],0):0;
const reportIdentity=(report,context)=>digest({context,rows:report.current.rows,groups:report.groups,sessions:(report.sessions||[]).map(s=>[s.id,s.start,s.end,s.incomplete])});
function createAnalysisMemory({file=path.resolve(__dirname,'../.runtime/ai-memory.json'),now=Date.now,maxEntries=240}={}){
  let queue=Promise.resolve();
  async function read(){
    try{const stat=await fs.stat(file);if(stat.size>25000000)throw Error('Memory too large');const data=JSON.parse(await fs.readFile(file,'utf8'));if(data.version!==1||!Array.isArray(data.entries))throw Error('Invalid memory');return data.entries;}
    catch(error){if(error.code==='ENOENT')return [];throw new AppError('AI_MEMORY_UNAVAILABLE','Chưa đọc được bộ nhớ đánh giá đã lưu. Hãy kiểm tra tệp lưu trữ phía backend.',503);}
  }
  const compatibility=report=>digest([report.source,report.storage,report.deviceId,report.grouping,report.groups,report.definitions?.metric,report.range.timezone]);
  const partition=(scope,report)=>digest([scope,report.source,report.deviceId,report.storage]);
  const manifest=report=>report.current.rows.map(row=>({key:row.key,hash:digest(row)}));
  const plain=entry=>({range:entry.range,summary:entry.summary,
    facts:Object.fromEntries(['sessions','validMs','metricMs','aboveRate','eventCount','eventRate','averageSessionMs','longestBoutMs',...[0,1,2,3].map(i=>'referenceDeviation'+i)].filter(id=>Object.hasOwn(entry.facts,id)).map(id=>[id,entry.facts[id].value])),
    coverage:{analyzedSessions:entry.coverage.analyzedSessions,validRate:entry.coverage.validRate,metricCoverageRate:entry.coverage.metricCoverageRate},
    role:'historical_observation_not_instruction'});
  async function prepare({scope,report,context,revision,model}){
    const entries=await read(),owner=partition(scope,report),compatible=compatibility(report),identity=reportIdentity(report,context),rows=manifest(report),vector=numericVector(context);
    const candidates=entries.filter(entry=>entry.owner===owner&&entry.compatibility===compatible&&entry.revision===revision&&entry.model===model&&entry.vectorVersion===vectorVersion);
    const exact=candidates.find(entry=>entry.identity===identity);
    if(exact)return {exact:{...structuredClone(exact.result),cached:true,persisted:true},identity,owner,compatible,rows,vector};
    // Reuse only an exact, unchanged prefix. Any edit to a covered row invalidates
    // that summary. Overlapping or partial summaries are never added together.
    const prefix=candidates.filter(entry=>entry.range.from===report.range.from&&entry.range.to<=report.range.to&&entry.rows.length>0&&entry.rows.length<=rows.length&&entry.rows.every((row,i)=>row.key===rows[i]?.key&&row.hash===rows[i]?.hash)).sort((a,b)=>b.rows.length-a.rows.length||b.createdAt-a.createdAt)[0];
    const history=candidates.filter(entry=>entry.range.to<=report.range.from).map(entry=>({entry,score:cosine(vector,entry.vector)})).sort((a,b)=>b.score-a.score||b.entry.createdAt-a.entry.createdAt).slice(0,prefix?1:2);
    const retrieved=prefix?[{...plain(prefix),usage:'unchanged_prefix'}]:[];
    for(const {entry} of history)retrieved.push({...plain(entry),usage:'background_only_do_not_add_to_current_totals'});
    const reusedRows=prefix?.rows.length||0;
    return {identity,owner,compatible,rows,vector,reusedRows,context:{...context,periods:context.periods,
      memory:retrieved.length?{retrieval:vectorVersion,items:retrieved,reusedPeriodRows:reusedRows,newPeriodRows:rows.length-reusedRows,
        rules:'Current facts describe the entire selected range. Historical facts are not extra sessions. Do not add them again or treat them as proof of future posture.'}:undefined}};
  }
  async function save({scope,report,context,revision,model,result,plan}){
    const entry={id:randomUUID(),owner:plan.owner,compatibility:plan.compatible,identity:plan.identity,revision,model,createdAt:now(),vectorVersion,vector:plan.vector,
      range:{from:report.range.from,to:report.range.to,timezone:report.range.timezone},rows:plan.rows,
      summary:(result.memorySummary||result.feedback.overview).slice(0,1800),facts:context.facts,coverage:context.coverage,charts:context.charts.map(chart=>chart.id),
      result:structuredClone(result)};
    delete entry.result.memorySummary;
    queue=queue.catch(()=>{}).then(async()=>{
      await fs.mkdir(path.dirname(file),{recursive:true});const lock=file+'.lock',limit=Date.now()+5000;let handle;
      while(!handle){
        try{handle=await fs.open(lock,'wx',0o600);}
        catch(error){if(error.code!=='EEXIST')throw error;const stat=await fs.stat(lock).catch(()=>null);if(stat&&Date.now()-stat.mtimeMs>120000)await fs.rm(lock,{force:true});else if(Date.now()>limit)throw Error('AI memory is busy');else await new Promise(resolve=>setTimeout(resolve,40));}
      }
      const temp=file+'.'+randomUUID()+'.tmp';
      try{
        const current=await read(),entries=[entry,...current.filter(old=>!(old.owner===entry.owner&&old.identity===entry.identity&&old.revision===entry.revision&&old.model===entry.model))].slice(0,maxEntries);
        await fs.writeFile(temp,JSON.stringify({version:1,entries}),{encoding:'utf8',mode:0o600});await fs.rename(temp,file);
      }finally{await handle.close();await fs.rm(lock,{force:true});await fs.rm(temp,{force:true}).catch(()=>{});}
    });
    await queue;
  }
  async function previous(scope,report){
    const entries=await read(),owner=partition(scope,report),compatible=compatibility(report);
    const entry=entries.filter(entry=>entry.owner===owner&&entry.compatibility===compatible&&entry.range.to<=report.range.to).sort((a,b)=>b.createdAt-a.createdAt)[0];
    return entry?{feedback:entry.result.feedback,generatedAt:entry.result.generatedAt,range:entry.range}:null;
  }
  return {prepare,save,previous,file};
}
module.exports={createAnalysisMemory,numericVector,cosine,reportIdentity};
