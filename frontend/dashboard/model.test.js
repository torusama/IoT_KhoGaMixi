const {test}=require('node:test');const assert=require('node:assert/strict');const {step}=require('./model');
const { BackendDashboard } = require('./backend-adapter');
test('account calibration uses personal MPU baselines and requests measurement-only sessions without vibration commands', async () => {
  const firmwareReference = { reference_rev: 'device_old', pitch_deg: [90,90,90,90] };
  let reference = null;
  let pitches = [12,8,-6,2];
  const sent = [];
  const dashboard = new BackendDashboard({ deviceId:'esp32_01', personalCalibration:true, api: {
    async device() { return {connection:'online',state:{state:'IDLE',boot_id:'boot_1',t_mono_us:1000000,config:{reference:firmwareReference,reference_rev:'device_old',calibration_rev:'c1',geometry_rev:'g1'},idle_sample:{t_mono_us:1000000,pitch_deg:pitches,relative_deg:[4,14,-8],sensor_quality:['OK','OK','OK','OK']}}}; },
    async request(path) { assert.equal(path,'/devices/esp32_01/calibration');return {reference,ready:!!reference,capture:null}; },
    async sessions() { return {items:[]}; }, async references() { return {items:[]}; },
    async send(_device,command,fields) {sent.push({command,fields});},
    async command() { return {status:'applied',payload:{command:'START'}}; }
  }});
  let result=await dashboard.handle({kind:'tick'});
  assert.equal(result.personalReference,null);
  assert.equal(result.personalReferenceReady,false);
  assert.deepEqual(result.pitch,pitches);
  reference={reference_rev:'personal_1',pitch_deg:[12,8,-6,2],relative_deg:[4,14,-8],captured_at_unix_ms:1234};
  pitches=[25,8,-6,2];
  result=await dashboard.handle({kind:'tick'});
  assert.deepEqual(result.personalReference.pitch,[12,8,-6,2]);
  assert.deepEqual(result.pitch,[25,8,-6,2]);
  await dashboard.handle({kind:'command',command:'START_SESSION',payload:{mode:'reference'}});
  assert.deepEqual(sent,[{command:'START',fields:{mode:'measurement_only',personal_calibration:true}}]);
});

test('setup gates history, reference lists and commands until a personal baseline is ready', async () => {
  let ready=false, historyReads=0, referenceReads=0, commandWrites=0;
  const device={connection:'online',state:{state:'IDLE',boot_id:'boot_1',t_mono_us:1000000,config:{calibration_rev:'c1',geometry_rev:'g1',reference_rev:null},idle_sample:{t_mono_us:1000000,pitch_deg:[12,8,-6,2],relative_deg:[4,14,-8],sensor_quality:['OK','OK','OK','OK']}}};
  const dashboard=new BackendDashboard({deviceId:'esp32_01',personalCalibration:true,allHistory:true,api:{
    async device(){return device;},
    async request(){return {ready,reference:ready?{reference_rev:'personal_1',pitch_deg:[12,8,-6,2]}:null,capture:null};},
    async sessions(query){historyReads++;assert.equal(query.device_id,undefined);return {items:[]};},
    async references(){referenceReads++;return {items:[]};},
    async send(){commandWrites++;}
  }});
  let result=await dashboard.handle({kind:'tick'});
  assert.equal(result.setupChecked,true);
  assert.equal(result.personalReferenceReady,false);
  assert.deepEqual([historyReads,referenceReads,commandWrites],[0,0,0]);
  await dashboard.handle({kind:'command',command:'START_SESSION'});
  await dashboard.handle({kind:'historyRefresh'});
  assert.deepEqual([historyReads,referenceReads,commandWrites],[0,0,0]);
  ready=true;
  result=await dashboard.handle({kind:'tick'});
  assert.equal(result.personalReferenceReady,true);
  assert.deepEqual([historyReads,referenceReads],[1,1]);
});

test('an account with no device stays in setup without requesting history', async()=>{
  const dashboard=new BackendDashboard({personalCalibration:true,api:{async sessions(){assert.fail('No history before setup');}}});
  const result=await dashboard.handle({kind:'tick'});
  assert.equal(result.setupChecked,true);
  assert.equal(result.deviceId,undefined);
  assert.deepEqual(result.history,[]);
});
const tick=(s,t)=>step(s,{kind:'tick'},t,'demo').state;
test('demo angles and missing sensor gaps',()=>{let s=tick(null,100000);assert.equal(s.pitch.length,4);assert.equal(s.relative[0],s.pitch[0]-s.pitch[1]);s=step(s,{kind:'scenario',value:'missing'},100001,'demo').state;s=tick(s,101000);assert.equal(s.pitch[2],null);assert.equal(s.pitch.length,4);assert.equal(s.samples.at(-1).pitch,null)});
test('session waits for matching applied acknowledgement',()=>{let s=tick(null,100000);s=step(s,{kind:'command',command:'START_SESSION'},100001,'demo').state;assert.equal(s.session,'idle');let c=s.pending;s=step(s,{kind:'ack',requestId:'wrong',deviceId:c.deviceId,commandType:c.commandType,status:'applied'},100002,'demo').state;assert.equal(s.session,'idle');s=step(s,{kind:'ack',requestId:c.requestId,deviceId:c.deviceId,commandType:c.commandType,status:'applied'},100003,'demo').state;assert.equal(s.session,'active')});
test('rejection and timeout do not start session',()=>{let s=tick(null,100000);s=step(s,{kind:'ackMode',value:'rejected'},100001,'demo').state;s=step(s,{kind:'command',command:'START_SESSION'},100002,'demo').state;s=tick(s,101100);assert.equal(s.session,'idle');assert.match(s.error,/từ chối/);s=step(s,{kind:'ackMode',value:'timeout'},101200,'demo').state;s=step(s,{kind:'command',command:'START_SESSION'},101201,'demo').state;s=tick(s,110000);assert.equal(s.session,'idle');assert.match(s.error,/Hết thời gian/)});
test('production never generates demo data',()=>{let s=step(null,{kind:'tick'},100000,'production').state;assert.equal(s.pitch,undefined);assert.equal(s.connection,'offline');assert.equal(s.history.length,0)});
test('invalid intervals do not add to valid measurement time',()=>{let s=tick(null,100000);s=step(s,{kind:'command',command:'START_SESSION'},100001,'demo').state;s=tick(s,101100);s=tick(s,102000);let before=s.validMs;s=step(s,{kind:'scenario',value:'missing'},102001,'demo').state;s=tick(s,103000);assert.equal(s.validMs,before)});

test('demo settings validate distances and hysteresis',()=>{let s=tick(null,100000);const v={trigger:15,release:10,hold:30,cooldown:60,distances:[70,80,90]};s=step(s,{kind:'demoSettings',value:v},100001,'demo').state;assert.deepEqual(s.distances,[70,80,90]);s=step(s,{kind:'demoSettings',value:{...v,release:20}},100002,'demo').state;assert.match(s.error,/không hợp lệ/);assert.equal(s.demoSettings.release,10)});

test('missing sensor blocks session and leaves other sensors visible',()=>{let s=tick(null,100000);s=step(s,{kind:'scenario',value:'missing'},100001,'demo').state;s=tick(s,101000);assert.deepEqual(s.sensorStatus,['ok','ok','missing','ok']);assert.equal(s.relative[1],null);s=step(s,{kind:'command',command:'START_SESSION'},101001,'demo').state;assert.equal(s.pending,null);assert.equal(s.session,'idle')});

test('demo session notes and writing mode remain separate from production',()=>{let s=tick(null,100000);const id=s.history[0].id;s=step(s,{kind:'sessionNote',id,value:'Demo note'},100001,'demo').state;assert.equal(s.history[0].note,'Demo note');s=step(s,{kind:'writingMode',value:true},100002,'demo').state;assert.equal(s.writingMode,true);let p=step(null,{kind:'writingMode',value:true},100000,'production').state;assert.equal(p.writingMode,undefined)});

test('connected diagnostic history displays a saved session without configured distances', async () => {
  const sessionId = 'spt_diagnostic';
  const api = {
    async session() {
      return {
        meta: { session_id: sessionId, diagnostic_only: true, status: 'stopped', storage_status: 'saved' },
        summary: { elapsed_ms: 5000, valid_measurement_ms: 0, invalid_ms: 5000 },
        config_snapshot: { diagnostic_only: true, reference_rev: null, calibration_rev: 'imu_pitch_v1', distances_mm: null }
      };
    },
    async history() { return { items: [], next_cursor: null }; }
  };
  const dashboard = new BackendDashboard({ api, deviceId: 'esp32_01' });
  dashboard.state.history = [{ id: sessionId }];
  const state = await dashboard.handle({ kind: 'historyDetail', id: sessionId });
  assert.equal(state.historyDetails[sessionId].saved, true);
  assert.equal(state.historyDetails[sessionId].conditions, 'Chẩn đoán cảm biến · imu_pitch_v1');
});

test('connected dashboard only shows a running session while the device is online', async () => {
  const sessionId = 'spt_previous_session';
  const started = Date.UTC(2026, 10, 28);
  let connection = 'offline';
  let wireState = { state: 'RUNNING', session_id: sessionId };
  let backendAvailable = true;
  let sessionReads = 0;
  let historyReads = 0;
  const dashboard = new BackendDashboard({
    deviceId: 'esp32_01',
    api: {
      async device() {
        if (!backendAvailable) throw new Error('Backend unavailable');
        return { connection, state: wireState };
      },
      async session() {
        sessionReads++;
        return { meta: { started_at_ms: started } };
      },
      async sessions() {
        historyReads++;
        return { items: [{ session_id: sessionId, started_at_ms: started, status: wireState.state === 'IDLE' ? 'stopped' : 'running' }] };
      }
    }
  });
  const poll = () => dashboard.handle({ kind: 'tick' });

  let state = await poll();
  assert.equal(state.session, 'idle');
  assert.equal(state.started, null);
  assert.equal(sessionReads, 0);
  assert.equal(state.history[0].id, sessionId);

  connection = 'online';
  state = await poll();
  assert.equal(state.session, 'active');
  assert.equal(state.started, started);

  connection = 'stale';
  state = await poll();
  assert.equal(state.session, 'idle');
  assert.equal(state.started, null);
  assert.equal(sessionReads, 1);
  assert.equal(historyReads, 1);

  connection = 'online';
  state = await poll();
  assert.equal(state.session, 'active');
  backendAvailable = false;
  state = await poll();
  assert.equal(state.connection, 'offline');
  assert.equal(state.session, 'idle');
  assert.equal(state.started, null);

  backendAvailable = true;
  wireState = { state: 'IDLE' };
  state = await poll();
  assert.equal(state.session, 'idle');
  assert.equal(state.history[0].status, 'Đã kết thúc');
});
