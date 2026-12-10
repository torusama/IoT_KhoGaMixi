'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {LivePose,openLivePose}=require('../../backend/logic/live-pose');
const {fixture,state,snapshot,config}=require('./helpers');
const {relativeAngles}=require('../../backend/logic/reference');
const {AccountRuntime}=require('../../backend/logic/account-runtime');
const {FileStore}=require('../../backend/integrations/firebase/store');
const {accountRoute}=require('../../backend/node-red/api');
const http=require('node:http');
const {once}=require('node:events');
const {createAccountGateway}=require('../../frontend/dashboard/account-gateway');

const pose=(sequence=1)=>({schema_version:2,device_id:'esp32_01',boot_id:'boot_1',config_rev:'cfg_1',geometry_rev:'g_1',calibration_rev:'c_1',
  state:'IDLE',session_id:null,sample_seq:sequence,t_mono_us:sequence*50000,pitch_deg:[12,8,-6,2],relative_deg:relativeAngles([12,8,-6,2]),sensor_quality:['OK','OK','OK','OK']});
const response=()=>{const res=new EventEmitter();res.status=()=>res;res.set=()=>res;res.flushHeaders=()=>{};res.chunks=[];res.write=chunk=>{res.chunks.push(chunk);return true;};res.end=()=>{res.ended=true;res.emit('close');};return res;};

test('20Hz live preview bypasses storage and the durable per-device queue',async()=>{
  const f=await fixture();await f.ingest(state());
  let liveCount=0;f.service.livePose.on('pose',()=>liveCount++);
  f.store.get=()=>{assert.fail('Preview must not read database');};
  f.store.update=()=>{assert.fail('Preview must not write database');};
  let release;const blocked=f.service.serial('esp32_01',()=>new Promise(resolve=>{release=resolve;}));
  await Promise.resolve();
  for(let i=1;i<=20;i++)assert.equal((await f.service.ingest('posture/esp32_01/live',pose(i))).live,true);
  assert.equal(liveCount,20);
  assert.equal(f.service.livePose.snapshot('esp32_01').sample_seq,20);
  release();await blocked;f.service.analyticsRecorder.close=async()=>{};await f.service.close();
});

test('live frames reject retained, malformed, cross-device and inconsistent samples, and ignore old context',()=>{
  let now=1000;const hub=new LivePose(()=>now),device={state:state()};
  const accept=(value,retained=false)=>hub.accept('posture/esp32_01/live',value,retained,device);
  assert.throws(()=>accept(pose(),true),{code:'RETAINED_FORBIDDEN'});
  assert.throws(()=>accept({...pose(),device_id:'esp32_02'}),{code:'DEVICE_MISMATCH'});
  assert.throws(()=>accept({...pose(),pitch_deg:[0,0,0,null]}),{code:'INVALID_MESSAGE'});
  assert.throws(()=>accept({...pose(),relative_deg:[100,0,0]}),{code:'ANGLE_CONVENTION_MISMATCH'});
  assert.equal(accept({...pose(),boot_id:'old_boot'}).ignored,'LIVE_CONTEXT_PENDING');
  accept({...pose(),secret:'never-forward'});
  assert.equal(hub.snapshot('esp32_01').secret,undefined);
  assert.equal(accept(pose()).ignored,'LIVE_OUT_OF_ORDER');
  now+=1001;assert.equal(hub.snapshot('esp32_01'),null);
});

test('live stream is scoped to the authenticated device owner and closes on detach',async()=>{
  const store=await new FileStore().init();await store.update({'device_owners/esp32_01':{uid:'alice',linked_at_ms:1}});
  const runtime=await new AccountRuntime({store,config,accounts:{authenticate:async req=>({uid:req.uid,expiresAt:Date.now()+60000}),auth:{}},transport:{connected:true,async close(){},async publish(){}}}).init();
  await runtime.ingest('posture/esp32_01/state',state(),{});
  const clients=new Set(),res=response();
  const request=uid=>({uid,url:'/api/v1/devices/esp32_01/live',method:'GET',headers:{}});
  await assert.rejects(accountRoute(runtime,request('bob'),res,clients),{code:'DEVICE_NOT_FOUND'});
  await accountRoute(runtime,request('alice'),res,clients);
  assert.equal(clients.size,1);
  await runtime.ingest('posture/esp32_01/live',pose(1),{});
  assert.match(res.chunks[0],/event: pose/);
  const {service}=await runtime.forUser('alice');runtime.owners.delete('esp32_01');
  service.livePose.emit('pose',{...pose(2),received_at_ms:Date.now()});
  assert.equal(res.ended,true);assert.equal(clients.size,0);assert.equal(service.livePose.listenerCount('pose'),0);
  await runtime.close();
});

test('a slow SSE client is disconnected instead of accumulating delayed frames',()=>{
  const livePose=new LivePose(),res=response(),clients=new Set();res.write=()=>false;
  openLivePose({livePose},'esp32_01',{},res,clients);
  livePose.emit('pose',pose());
  assert.equal(res.ended,true);assert.equal(clients.size,0);
});

test('authenticated live frames traverse the HTTP gateway immediately without JSON buffering',async t=>{
  const store=await new FileStore().init();await store.update({'device_owners/esp32_01':{uid:'alice',linked_at_ms:1}});
  const runtime=await new AccountRuntime({store,config,accounts:{authenticate:async req=>{
    assert.equal(req.headers.cookie,'spt_session=alice.token');return {uid:'alice',expiresAt:Date.now()+60000};
  },auth:{}},transport:{connected:true,async close(){},async publish(){}}}).init();
  await runtime.ingest('posture/esp32_01/state',state(),{});
  const decorate=res=>{res.status=code=>{res.statusCode=code;return res;};res.set=(key,value)=>{if(typeof key==='object'){for(const [k,v]of Object.entries(key))res.setHeader(k,v);}else res.setHeader(key,value);return res;};res.json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};return res;};
  const clients=new Set();
  const backend=http.createServer(async(req,res)=>{decorate(res);try{const result=await accountRoute(runtime,req,res,clients);if(result!==undefined)res.json(result);}catch(error){res.status(error.status||500).json({error:{code:error.code}});}});
  backend.listen(0,'127.0.0.1');await once(backend,'listening');
  const gateway=createAccountGateway(`http://127.0.0.1:${backend.address().port}`);
  const proxy=http.createServer((req,res)=>{req.originalUrl=req.url;void gateway(req,decorate(res));});
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  let timer;
  t.after(async()=>{clearInterval(timer);for(const c of clients)c.end();proxy.closeAllConnections();backend.closeAllConnections();await Promise.all([new Promise(resolve=>proxy.close(resolve)),new Promise(resolve=>backend.close(resolve))]);await runtime.close();});
  const streamed=await fetch(`http://127.0.0.1:${proxy.address().port}/spt/account/api/v1/devices/esp32_01/live`,{headers:{Cookie:'spt_session=alice.token','X-SPT-Account':'alice'},signal:AbortSignal.timeout(5000)});
  assert.equal(streamed.status,200);assert.match(streamed.headers.get('content-type'),/text\/event-stream/);
  let sequence=0;timer=setInterval(()=>{void runtime.ingest('posture/esp32_01/live',pose(++sequence),{});},50);
  const reader=streamed.body.getReader(),decoder=new TextDecoder(),delays=[];let buffer='';
  while(delays.length<10){const {value,done}=await reader.read();assert.equal(done,false);buffer+=decoder.decode(value,{stream:true});let end;while((end=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,end);buffer=buffer.slice(end+2);const line=block.split('\n').find(l=>l.startsWith('data: '));if(line){const frame=JSON.parse(line.slice(6));delays.push(Date.now()-frame.received_at_ms);}}}
  await reader.cancel();assert.ok(Math.max(...delays)<250,`Gateway should stream frames without buffering: ${delays}`);
  console.log('Live HTTP gateway latency ms:',JSON.stringify(delays));
});
