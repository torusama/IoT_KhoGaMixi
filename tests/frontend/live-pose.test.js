'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {LiveClient}=require('../../frontend/dashboard/live-client');
const {BackendDashboard}=require('../../frontend/dashboard/backend-adapter');
const view=require('../../frontend/dashboard/view-math');
const pose=sequence=>({device_id:'esp32_01',boot_id:'boot_1',config_rev:'cfg_1',geometry_rev:'g_1',calibration_rev:'c_1',sample_seq:sequence,
  pitch_deg:[sequence,2,3,4],relative_deg:[sequence-2,-1,-1],sensor_quality:['OK','OK','OK','OK'],received_at_ms:Date.now()});
test('live data updates immediately and a slower REST response cannot rewind the model',async()=>{
  const adapter=new BackendDashboard({deviceId:'esp32_01',api:{}});
  Object.assign(adapter.state,{bootId:'boot_1',configRev:'cfg_1',geometryRev:'g_1',calibrationRev:'c_1'});
  let finishPoll;
  adapter.poll=()=>new Promise(resolve=>{finishPoll=()=>{adapter.state.pitch=[0,0,0,0];resolve();};});
  const pending=adapter.handle({kind:'tick'});await Promise.resolve();
  const patch=adapter.acceptLive(pose(30));
  assert.equal(patch.pitch[0],30);
  assert.equal(adapter.acceptLive(pose(29)),null);
  finishPoll();assert.equal((await pending).pitch[0],30);
  adapter.liveReceived=Date.now()-1000;assert.equal(adapter.livePatch(),null);
});
test('idle MPU preview supplies all seven pitch and relative chart lines without creating session samples',async t=>{
  let now=100000;t.mock.method(Date,'now',()=>now);
  const adapter=new BackendDashboard({deviceId:'esp32_01',api:{}});
  Object.assign(adapter.state,{bootId:'boot_1',configRev:'cfg_1',geometryRev:'g_1',calibrationRev:'c_1'});
  for(let seq=1;seq<=4;seq++){now+=50;adapter.acceptLive(pose(seq));}
  const patch=adapter.livePatch();
  assert.equal(adapter.state.session,'idle');assert.deepEqual(adapter.state.samples,[]);
  assert.equal(patch.liveSamples.length,4);
  for(let index=0;index<7;index++)assert.match(view.timeline(patch.liveSamples,index,10),/ L/);
  assert.deepEqual(patch.liveSamples.at(-1).relative,[2,-1,-1]);
  const saved=structuredClone(patch.liveSamples);
  adapter.poll=async()=>{adapter.state.pitch=[0,0,0,0];adapter.state.samples=[];};
  const polled=await adapter.handle({kind:'tick'});
  assert.deepEqual(polled.liveSamples,saved);assert.equal(polled.pitch[0],4);
  assert.equal(adapter.acceptLive(pose(3)),null);assert.equal(adapter.state.liveSamples.length,4);
});
test('preview keeps the last 60 seconds, marks missing sensors and breaks across outages or context changes',t=>{
  let now=100000;t.mock.method(Date,'now',()=>now);
  const adapter=new BackendDashboard({deviceId:'esp32_01',api:{}});
  Object.assign(adapter.state,{bootId:'boot_1',configRev:'cfg_1',geometryRev:'g_1',calibrationRev:'c_1'});
  for(let seq=1;seq<=1300;seq++){now+=50;adapter.acceptLive(pose(seq));}
  const samples=adapter.state.liveSamples;
  assert.equal(samples.length,1201);assert.equal(samples.at(-1).t-samples[0].t,60000);
  const partial=pose(1301);partial.sensor_quality[2]='MISSING';now+=50;
  assert.deepEqual(adapter.acceptLive(partial).liveSamples.at(-1).pitch,[1301,2,null,4]);
  assert.deepEqual(adapter.state.liveSamples.at(-1).relative,[1299,null,null]);
  now+=900;const after=adapter.acceptLive(pose(1302));assert.equal(after.liveSamples.at(-1).gapBefore,true);
  const path=view.timeline(after.liveSamples,2,10);assert.equal((path.match(/ M/g)||[]).length,2);
  now+=50;const reboot={...pose(1),boot_id:'boot_2'};
  assert.equal(adapter.acceptLive(reboot),null);
  adapter.state.bootId='boot_2';now+=50;
  assert.equal(adapter.acceptLive({...reboot,sample_seq:2}).liveSamples.length,1);
  const other=new BackendDashboard({deviceId:'esp32_other',api:{}});assert.deepEqual(other.state.liveSamples,[]);
});
test('SSE decoding handles partial chunks and stops cleanly without replaying buffered poses',async()=>{
  const data='event: pose\ndata: '+JSON.stringify(pose(1))+'\n\nevent: pose\ndata: '+JSON.stringify(pose(2))+'\n\n';
  let client;const frames=[];
  client=new LiveClient({deviceId:'esp32_01',uid:'alice',fetchImpl:async(url,options)=>{
    assert.match(url,/devices\/esp32_01\/live$/);assert.equal(options.headers['X-SPT-Account'],'alice');
    const encoded=new TextEncoder().encode(data);return new Response(new ReadableStream({start(controller){controller.enqueue(encoded.slice(0,21));controller.enqueue(encoded.slice(21));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});
  },onFrame:frame=>{frames.push(frame.sample_seq);if(frames.length===2)client.stop();},onUnauthorized:()=>assert.fail()});
  await client.run();assert.deepEqual(frames,[1,2]);
});
test('an expired authenticated session stops streaming and clears account state',async()=>{
  let cleared=0;const client=new LiveClient({deviceId:'esp32_01',uid:'alice',fetchImpl:async()=>new Response('{}',{status:401}),onUnauthorized:()=>cleared++,onFrame:()=>assert.fail()});
  await client.run();assert.equal(cleared,1);assert.equal(client.stopped,true);
});
