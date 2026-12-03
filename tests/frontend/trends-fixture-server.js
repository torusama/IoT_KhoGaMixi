'use strict';
// Isolated, explicitly simulated UI fixtures. Never pointed at the user's store.
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs/promises');
const {FileStore}=require('../../backend/integrations/firebase/store');
const {PostureService}=require('../../backend/logic/service');
const {route}=require('../../backend/node-red/api');
const {record,vibrationFixture}=require('../backend/analytics-fixtures');
const {normalizeSession}=require('../../backend/analytics/adapter');
const {emptyAngle,addAngle}=require('../../backend/analytics/statistics');
const {DAY,dayKey,dayStart}=require('../../backend/analytics/time');
async function startFixture({port=1886}={}) {
  const file=path.resolve(__dirname,'../../.runtime/f04-fixture-data/store.json');
  await fs.mkdir(path.dirname(file),{recursive:true});
  const store=await new FileStore().init(),updates={};
  const today=dayStart(dayKey(Date.now()));
  for(let i=0;i<14;i++) {
    const name=`test_session_${String(i).padStart(2,'0')}`,r=record(name,{start:today-(13-i)*DAY+10*3600000,validMs:(30+i)*60000,aboveMs:(5+i%4)*60000,simulated:true});
    const totals=normalizeSession(r).totals;
    totals.angles=Array.from({length:7},(_,j)=>{const out=emptyAngle(),value=(j<4?18-j*3:7+(j-4)*3)+Math.sin(i/2+j)*4;addAngle(out,value-2,totals.validMs/2,0);addAngle(out,value+2,totals.validMs/2,0);return out;});
    r.analytics_v1={days:{[dayKey(r.meta.started_at_ms)]:totals}};
    r.events=Object.fromEntries(Array.from({length:i%4},(_,n)=>[`prolonged_${n}`,{event_id:`prolonged_${n}`,event_seq:1,type:'prolonged',vibrated:false,started_at_mono_us:1000000+n*1000000}]));
    updates[`sessions/${name}`]=r;updates[`device_sessions/esp32_01/${name}`]=true;
  }
  const v=vibrationFixture();v.r.meta.simulated=true;v.r.meta.started_at_ms=today-DAY+14*3600000;v.r.meta.ended_at_ms=v.r.meta.started_at_ms+40000;
  v.r.events={auto:v.event,old:{...v.event,event_id:'old',vibrated_at_mono_us:undefined}};
  // JSON serialization deliberately mirrors actual persisted JSON values.
  v.r.events=JSON.parse(JSON.stringify(v.r.events));
  v.r.analytics_v1={event_windows:{auto:{frames:JSON.parse(JSON.stringify(v.frames))}}};
  v.r.keyframes=Object.fromEntries(v.frames.filter((_,i)=>i%50===0).map((frame,i)=>['frame_'+i,JSON.parse(JSON.stringify(frame))]));
  updates['sessions/vibration']=v.r;updates['device_sessions/esp32_01/vibration']=true;
  await store.update(updates);await fs.writeFile(file,JSON.stringify(store.data));
  const service=await new PostureService({store,transport:{connected:false,close:async()=>{}},config:{keyframeIntervalMs:5000,staleMs:6000,offlineMs:15000}}).init();
  let failure=false;
  const server=http.createServer(async(req,res)=>{
    res.status=function(code){this.statusCode=code;return this;};res.json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
    req.originalUrl=req.url;
    if(req.url==='/fixture/fail'){failure=true;return res.json({ok:true});}
    if(req.url==='/fixture/recover'){failure=false;service.analytics.cache.clear();return res.json({ok:true});}
    try {if(failure&&req.url.startsWith('/api/v1/reports/trends'))throw Object.assign(new Error('Fixture storage unavailable'),{status:503,code:'STORAGE_UNAVAILABLE'});
      const result=await route(service,req,res,new Set());if(result!==undefined)res.json(result);
    }catch(error){res.status(error.status||500).json({error:{code:error.code||'INTERNAL_ERROR',message:error.message}});}
  });
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
  return {server,service,async close(){await new Promise(resolve=>server.close(resolve));await service.close();}};
}
if(require.main===module)startFixture({port:Number(process.env.F04_FIXTURE_PORT||1886)}).then(fixture=>{
  console.log('F04 simulated UI fixture ready');for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>fixture.close());
}).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={startFixture};
