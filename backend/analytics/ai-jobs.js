'use strict';
const {randomUUID}=require('node:crypto');
const {AppError}=require('../logic/errors');
function createAnalysisJobs({now=Date.now,limit=32,ttlMs=1800000}={}){
  const jobs=new Map(),index=new Map();
  const processing=job=>({status:'processing',provider:'NVIDIA',jobId:job.id,pollAfter:2,startedAt:job.startedAt});
  function poll(id,scope){const job=jobs.get(id);if(!job||job.scope!==scope||now()-job.startedAt>ttlMs)throw new AppError('AI_JOB_NOT_FOUND','Lượt đánh giá đã hết hạn. Bạn thử lại nhé.',404);return job.result||processing(job);}
  function remove(id){const job=jobs.get(id);if(job&&index.get(job.key)===id)index.delete(job.key);jobs.delete(id);}
  function start({scope,fingerprint,run,retry=false}){
    for(const [id,job] of jobs)if(job.result&&now()-job.startedAt>ttlMs)remove(id);
    const key=scope+':'+fingerprint,existingId=index.get(key),existing=jobs.get(existingId);
    if(existing){
      if(!existing.result)return processing(existing);
      if(existing.result.status==='ready')return {...structuredClone(existing.result),cached:true};
      if(existing.result.status==='waiting'&&existing.result.retryAt<=now())remove(existingId);
      else if(!retry)return structuredClone(existing.result);
    }
    if(jobs.size>=limit){const old=[...jobs].find(([,job])=>job.result);if(old)remove(old[0]);else throw new AppError('AI_BUSY','Đang có nhiều lượt đánh giá. Bạn thử lại sau nhé.',503);}
    const job={id:randomUUID(),key,scope,startedAt:now(),result:null};jobs.set(job.id,job);index.set(key,job.id);
    // Work survives a browser HTTP abort; all callers poll the same job.
    Promise.resolve().then(run).then(result=>{job.result=result.status==='waiting'?{...result,retryAt:result.retryAt||now()+(result.retryAfter||60)*1000}:result;},error=>{job.result={status:'failed',provider:'NVIDIA',error:{code:error.code||'AI_UNAVAILABLE',message:error.code?error.message:'Chưa nhận được đánh giá AI. Bạn thử lại nhé.'}};});
    return processing(job);
  }
  return {start,poll};
}
module.exports={createAnalysisJobs};
