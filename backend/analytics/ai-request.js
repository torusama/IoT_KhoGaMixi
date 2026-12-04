'use strict';
const {aiInsights,analysisCacheKey}=require('./ai-insights');
const {previewReport}=require('./preview');
const {AppError}=require('../logic/errors');
const {createHash}=require('node:crypto');
const {createAnalysisJobs}=require('./ai-jobs');
const jobs=createAnalysisJobs();
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function requestScope(input){
  if(!input.preview)return 'history:'+String(input.filters?.device_id||'default');
  const token=input.preview.memory_scope;
  return 'demo:'+hash(typeof token==='string'&&/^[A-Za-z0-9_-]{12,100}$/.test(token)?token:(input.preview.sessions||[]).map(item=>item.meta?.session_id).sort());
}

async function analyzeRequest(analytics,input,ai=aiInsights,uid){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new AppError('INVALID_QUERY','Yêu cầu nhận xét không hợp lệ.',400);
  if(uid&&input.preview)throw new AppError('INVALID_QUERY','Dữ liệu Demo dùng đường dẫn riêng.',400);
  const scope=uid?'account:'+uid+':'+requestScope(input):requestScope(input);
  if(input.jobId){if(typeof input.jobId!=='string')throw new AppError('INVALID_QUERY','Lượt đánh giá không hợp lệ.',400);return jobs.poll(input.jobId,scope);}
  const state=ai.status();if(state.status!=='available')return state;
  // Rebuild the selected report server-side; never accept arbitrary client claims as real history.
  const report=input.preview?await previewReport(input.preview):await analytics.report({...input.filters,completed_only:'1'});
  if(input.async===true){
    const saved=await ai.recall?.(report,{scope});if(saved)return saved;
    return jobs.start({scope,fingerprint:report.current?.totals?analysisCacheKey(report):hash(report),retry:input.retry===true,run:async()=>{
    try{return await ai.generate(report,{scope});}
    catch(error){return {status:'failed',provider:'NVIDIA',error:{code:error.code||'AI_UNAVAILABLE',message:error.code?error.message:'Chưa nhận được đánh giá AI. Bạn thử lại nhé.'},previous:error.previous||undefined};}
  }});}
  return ai.generate(report,{scope});
}
module.exports={analyzeRequest,requestScope};
