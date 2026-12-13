'use strict';
const { parseEnv } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
function withAnalysisKey(report){return {...report,analysisKey:require('../../backend/analytics/ai-insights').analysisCacheKey(report)};}

// Browser requests stay same-origin; credentials never leave this server.
function backendConfig(options = {}) {
  const envPath=path.resolve(__dirname,'../../backend/.env');
  const local=fs.existsSync(envPath)?parseEnv(fs.readFileSync(envPath,'utf8')):{};
  const token=options.token||process.env.SPT_API_TOKEN||process.env.API_TOKEN||local.API_TOKEN;
  const base=(options.baseUrl||process.env.SPT_BACKEND_URL||`http://127.0.0.1:${local.PORT||1880}`).replace(/\/$/,'');
  const deviceId=options.deviceId||process.env.SPT_DEVICE_ID||local.DEVICE_ID||'esp32_01';
  const fetchImpl = options.fetchImpl || fetch;
  return {token,base,deviceId,fetchImpl};
}
function createTrendsGateway(options = {}) {
  const {token,base,deviceId,fetchImpl}=backendConfig(options);
  let legacyAnalytics;
  async function historyRequest(route) {
    const response = await fetchImpl(`${base}/api/v1${route}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000)
    });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error(body.error?.message || 'Không đọc được Nhật ký.'), { status: response.status });
    return body;
  }
  return async function gateway(req,res) {
    res.set('Cache-Control','no-store');
    if(!token)return res.status(503).json({error:{code:'BACKEND_NOT_CONFIGURED',message:'Chưa cấu hình kết nối backend để đọc lịch sử.'}});
    const url=new URL(req.originalUrl,'http://localhost'),query=new URLSearchParams(url.searchParams);
    query.set('device_id',deviceId);
    const session=/^\/spt\/analytics\/sessions\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    const route=session?`/reports/trends/sessions/${session[1]}`:'/reports/trends';
    const abort=new AbortController(),closed=()=>abort.abort();res.on('close',closed);
    const timeout=setTimeout(()=>abort.abort(),25000);
    try {
      const response=await fetchImpl(`${base}/api/v1${route}?${query}`,{headers:{Authorization:`Bearer ${token}`},signal:abort.signal});
      const body=await response.json();
      const missingRoute=response.status===404&&body.error?.code==='NOT_FOUND'&&body.error?.message==='Unknown API route';
      const olderReport=!session&&response.ok&&body.version===1&&body.current&&!body.current.habits;
      if (missingRoute || olderReport) {
        if (!legacyAnalytics) {
          const { HistoryApiAnalytics } = require('./history-api-analytics');
          legacyAnalytics = new HistoryApiAnalytics(historyRequest);
        }
        const filters = Object.fromEntries(query);
        const report = session ? await legacyAnalytics.detail(session[1], filters) : await legacyAnalytics.report(filters);
        if (abort.signal.aborted) throw new Error('History request timed out');
        if (!res.writableEnded) res.json(session?report:withAnalysisKey(report));
        return;
      }
      if(!res.writableEnded)res.status(response.status).json(response.ok&&!session?withAnalysisKey(body):body);
    }catch(error){if(!res.writableEnded)res.status(error.status || 503).json({error:{code:'HISTORY_UNAVAILABLE',message:error.status===401||error.status===403?'Không có quyền đọc lịch sử. Kiểm tra cấu hình xác thực backend.':'Không đọc được lịch sử từ backend. Kiểm tra kết nối và dịch vụ lưu trữ.'}});}
    finally{clearTimeout(timeout);res.off('close',closed);}
  };
}
module.exports={createTrendsGateway};
async function readJsonBody(req, limit=8388608){
  const {AppError}=require('../../backend/logic/errors');
  if(req.headers?.origin&&new URL(req.headers.origin).host!==req.headers.host)throw new AppError('ORIGIN_FORBIDDEN','Nguồn yêu cầu không được phép.',403);
  let input=req.body;
  if(!input||typeof input!=='object'){
    let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>limit)throw new AppError('TOO_LARGE','Dữ liệu yêu cầu quá lớn.',413);}
    try{input=JSON.parse(body);}catch{throw new AppError('INVALID_QUERY','Dữ liệu yêu cầu không hợp lệ.',400);}
  }else if(Buffer.byteLength(JSON.stringify(input))>limit)throw new AppError('TOO_LARGE','Dữ liệu yêu cầu quá lớn.',413);
  if(!input||typeof input!=='object'||Array.isArray(input))throw new AppError('INVALID_QUERY','Dữ liệu yêu cầu không hợp lệ.',400);
  return input;
}
function createInsightsGateway(options={}){
  const {token,base,deviceId,fetchImpl}=backendConfig(options);let analytics;
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{
      const parsed=await readJsonBody(req),input={...parsed,filters:{...parsed.filters,device_id:deviceId}};
      if(options.previewOnly&&!parsed.preview)return res.status(403).json({error:{code:'ACCOUNT_REQUIRED',message:'Đăng nhập để xem nhận xét về các phiên của bạn.'}});
      const analyze=options.analyze||require('../../backend/analytics/ai-request').analyzeRequest;
      if(input.jobId)return res.json(await analyze(null,input));
      // Browser Demo belongs to the isolated server-side preview pipeline. Its
      // summaries can exceed the device-command API's 32 KiB body limit.
      if(input.preview)return res.json(await analyze(null,input));
      if(!token&&!input.preview)return res.status(503).json({error:{code:'BACKEND_NOT_CONFIGURED',message:'Chưa kết nối được lịch sử để tạo nhận xét.'}});
      if(token){
        // Read a trusted report, then use the current NVIDIA pool here. An older
        // backend process must never send this request through its old AI provider.
        const query=new URLSearchParams({...input.filters,completed_only:'1'});
        const response=await fetchImpl(base+'/api/v1/reports/trends?'+query,{method:'GET',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token}});
        let body;
        try{body=await response.json();}catch{
          throw Object.assign(new Error('Chưa đọc được các phiên để nhận xét. Bạn thử lại nhé.'),{status:502,code:'AI_BACKEND_RESPONSE_INVALID'});
        }
        if(response.ok&&body.current?.habits)return res.json(await analyze({report:async()=>body},input));
        const missing=response.status===404&&body.error?.code==='NOT_FOUND'&&body.error?.message==='Unknown API route';
        if(!missing&&!response.ok)return res.status(response.status).json(body);
      }
      // Older runtimes use the same backend AI module with authenticated History reads.
      if(!analytics&&!input.preview){const {HistoryApiAnalytics}=require('./history-api-analytics');analytics=new HistoryApiAnalytics(async route=>{
        const response=await fetchImpl(base+'/api/v1'+route,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
        const body=await response.json();if(!response.ok)throw Object.assign(new Error('Không đọc được lịch sử để tạo nhận xét.'),{status:response.status});return body;
      });}
      return res.json(await analyze(analytics,input));
    }catch(error){return res.status(error.status||503).json({error:{code:error.code||'AI_UNAVAILABLE',message:error.status?error.message:'Chưa nhận được nhận xét AI. Bạn thử lại nhé.'}});}
  };
}
module.exports.readJsonBody=readJsonBody;
module.exports.createInsightsGateway=createInsightsGateway;
module.exports.preview = async function preview(req,res) {
  res.set('Cache-Control','no-store');
  try {
    const input=await readJsonBody(req);
    const detail=Object.hasOwn(input,'detail_session_id');
    const api=require('../../backend/analytics/preview');
    const result=await (detail?api.previewDetail(input):api.previewReport(input));res.json(detail?result:withAnalysisKey(result));
  }catch(error){res.status(error.status||400).json({error:{code:error.code||'INVALID_PREVIEW',message:error.status?error.message:'Không phân tích được dữ liệu Demo.'}});}
};
