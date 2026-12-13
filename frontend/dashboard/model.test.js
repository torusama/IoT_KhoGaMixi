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
  const dashboard=new BackendDashboard({personalCalibration:true,allHistory:true,api:{async sessions(){assert.fail('No history before setup');}}});
  const result=await dashboard.handle({kind:'tick'});
  assert.equal(result.setupChecked,true);
  assert.equal(result.deviceId,undefined);
  assert.deepEqual(result.history,[]);
});
const tick=(s,t)=>step(s,{kind:'tick'},t,'demo').state;
test('demo angles and missing sensor gaps',()=>{let s=tick(null,100000);assert.equal(s.pitch.length,4);assert.equal(s.relative[0],s.pitch[0]-s.pitch[1]);s=step(s,{kind:'scenario',value:'missing'},100001,'demo').state;s=tick(s,101000);assert.equal(s.pitch[2],null);assert.equal(s.pitch.length,4);assert.equal(s.samples.at(-1).pitch,null)});
test('demo reminder defaults use 5 degrees and zero hold for testing',()=>{const s=tick(null,100000);assert.deepEqual({trigger:s.demoSettings.trigger,release:s.demoSettings.release,hold:s.demoSettings.hold},{trigger:5,release:4,hold:0})});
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
        meta: { session_id: sessionId, diagnostic_only: true, mode: 'measurement_only', status: 'stopped', storage_status: 'saved' },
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
  assert.equal(state.historyDetails[sessionId].diagnosticOnly, true);
  assert.equal(state.historyDetails[sessionId].measurementMode, 'measurement_only');
  assert.equal(state.historyDetails[sessionId].sensorDistances, null);
});

test('refreshing new history retains loaded older pages and their cursor without duplicates', async () => {
  const session = id => ({ session_id: id, started_at_ms: Number(id.slice(4)), status: 'stopped' });
  const pages = new Map([
    [undefined, { items: ['ses_4', 'ses_3'].map(session), next_cursor: 'ses_3' }],
    ['ses_3', { items: ['ses_2', 'ses_1'].map(session), next_cursor: 'ses_1' }],
    ['ses_1', { items: ['ses_0'].map(session), next_cursor: null }]
  ]);
  const dashboard = new BackendDashboard({ api: { async sessions({ before }) { return pages.get(before); } } });
  await dashboard.handle({ kind: 'tick' });
  await dashboard.handle({ kind: 'historyMore' });
  pages.set(undefined, { items: ['ses_5', 'ses_4'].map(session), next_cursor: 'ses_4' });
  const refreshed = await dashboard.handle({ kind: 'historyLatest' });
  assert.deepEqual(refreshed.history.map(item => item.id), ['ses_5', 'ses_4', 'ses_3', 'ses_2', 'ses_1']);
  assert.equal(refreshed.historyCursor, 'ses_1');
  const full = await dashboard.handle({ kind: 'historyMore' });
  assert.equal(full.history.at(-1).id, 'ses_0');
  assert.equal(full.historyCursor, null);
});

test('connected history restores saved angle statistics and fetches earlier samples without rereading the report', async () => {
  const sessionId = 'spt_cluster_history';
  const frame = sample_seq => ({ sample_seq, sample_seq_first: sample_seq - 4, t_mono_us: sample_seq * 20000, pitch_deg: [null, 10, 15, 20] });
  const keyframeReads = [];
  let reportReads = 0;
  const dashboard = new BackendDashboard({ api: {
    async session() {
      return { meta: { session_id: sessionId, started_at_ms: 1000, diagnostic_only: true }, summary: { valid_metric_ms: 0 } };
    },
    async trendSession(id) {
      assert.equal(id, sessionId);
      reportReads++;
      return { angles: Array.from({ length: 7 }, (_, i) => ({ mean: i, min: i - 1, max: i + 1, weightMs: i === 2 ? 0 : 2000 })) };
    },
    async history(id, type, { before, limit }) {
      if (type === 'events') return { items: [] };
      assert.equal(limit, 200);
      keyframeReads.push(before);
      if (!before) return { items: [frame(15)], next_cursor: 'latest' };
      if (before === 'latest') return { items: [frame(10)], next_cursor: 'older' };
      return { items: [frame(5)], next_cursor: null };
    }
  } });
  const result = await dashboard.handle({ kind: 'historyDetail', id: sessionId });
  const detail = result.historyDetails[sessionId];
  assert.deepEqual(detail.samples.map(sample => [sample.firstSeq, sample.seq]), [[6, 10], [11, 15]]);
  assert.equal(detail.cursors.samples, 'older');
  assert.deepEqual(detail.angleStats.pitch[0], { mean_deg: 0, min_deg: -1, max_deg: 1 });
  assert.equal(detail.angleStats.pitch[2], null);
  assert.equal(detail.angleStats.relative[2].mean_deg, 6);
  assert.equal(detail.events, undefined);

  const more = await dashboard.handle({ kind: 'historyDetail', id: sessionId, more: 'samples' });
  assert.equal(more.historyDetails[sessionId].samples[0].seq, 5);
  assert.deepEqual(more.historyDetails[sessionId].angleStats, detail.angleStats);
  assert.deepEqual(keyframeReads, [undefined, 'latest', 'older']);
  assert.equal(reportReads, 1);
});

test('account history shows the selected device status and opens saved sessions from another device', async () => {
  const sessionId = 'spt_old_history';
  const meta = { session_id: sessionId, device_id: 'previous_device', status: 'stopped', storage_status: 'saved' };
  let connection = 'online';
  const api = {
    async device(id) {
      assert.equal(id, 'esp32_01');
      return { connection };
    },
    async sessions(query) {
      assert.equal(query.device_id, undefined);
      return { items: [meta] };
    },
    async request() { return { ready: true }; },
    async session() { return { meta }; },
    async history() { return { items: [] }; }
  };
  const dashboard = new BackendDashboard({ deviceId: 'esp32_01', allHistory: true, personalCalibration: true, api });

  const connected = await dashboard.handle({ kind: 'tick' });
  assert.equal(connected.connection, 'online');
  assert.equal(connected.history[0].id, sessionId);
  connection = 'offline';
  assert.equal((await dashboard.handle({ kind: 'tick' })).connection, 'offline');
  const detail = await dashboard.handle({ kind: 'historyDetail', id: sessionId });
  assert.equal(detail.historyDetails[sessionId].saved, true);

  const archived = new BackendDashboard({ allHistory: true, personalCalibration: true, archivedHistory: true, api });
  assert.equal((await archived.handle({ kind: 'tick' })).history[0].id, sessionId);
  assert.equal((await archived.handle({ kind: 'historyDetail', id: sessionId })).historyDetails[sessionId].saved, true);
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
  assert.equal((await poll()).started, started);

  connection = 'stale';
  state = await poll();
  assert.equal(state.session, 'idle');
  assert.equal(state.started, null);
  assert.equal(sessionReads, 2);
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

test('connected dashboard keeps live angles during a pending or failed session detail request', async () => {
  const id = 'spt_live';
  let rejectDetail;
  let requests = 0;
  let telemetry = { session_id: id, sample_seq: 5, t_mono_us: 2000000, sensor_quality: ['OK', 'OK', 'OK', 'OK'], pitch_deg: [1, 2, 3, 4] };
  const dashboard = new BackendDashboard({ deviceId: 'esp32_01', api: {
    async device() {
      return { connection: 'online', last_state_at_ms: 2000, telemetry,
        state: { state: 'RUNNING', session_id: id, started_at_mono_us: 1000000, t_mono_us: 2000000 } };
    },
    async session() {
      requests++;
      if (requests === 1) return new Promise((_, reject) => { rejectDetail = reject; });
      return { meta: { started_at_ms: 1000, started_at_mono_us: 1000000 }, summary: { valid_measurement_ms: 900 } };
    },
    async sessions() { return { items: [] }; }
  } });
  const poll = () => dashboard.handle({ kind: 'tick' });
  const first = await poll();
  assert.equal(first.session, 'active');
  assert.equal(first.started, 1000);
  assert.equal(first.samples.length, 1);
  await poll();
  assert.equal(requests, 1);
  rejectDetail(Object.assign(new Error('Storage unavailable'), { status: 503 }));
  telemetry = { ...telemetry, sample_seq: 6, t_mono_us: 2100000, pitch_deg: [5, 6, 7, 8] };
  const failed = await poll();
  assert.equal(failed.sessionDetailError, true);
  assert.equal(failed.connection, 'online');
  assert.deepEqual(failed.sensorStatus, ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(failed.pitch, telemetry.pitch_deg);
  assert.equal(failed.samples.length, 2);
  await new Promise(setImmediate);
  await poll();
  await new Promise(setImmediate);
  const recovered = await poll();
  assert.equal(recovered.sessionDetailError, false);
  assert.equal(recovered.validMs, 900);
});

test('connected dashboard keeps the last reading from the closing session and then uses idle readings', async () => {
  const sessionId = 'spt_closing';
  const telemetry = { session_id: sessionId, sensor_quality: ['OK', 'OK', 'OK', 'OK'], pitch_deg: [1, 2, 3, 4] };
  const idleSample = { t_mono_us: 6990000, sensor_quality: ['OK', 'OK', 'MISSING', 'OK'], pitch_deg: [5, 6, null, 8] };
  const device = { connection: 'online', state: { state: 'STOPPING', session_id: sessionId }, telemetry, telemetry_stale: false };
  const dashboard = new BackendDashboard({ deviceId: 'esp32_01', api: {
    async device() { return device; },
    async sessions() { return { items: [] }; }
  } });

  let state = await dashboard.handle({ kind: 'tick' });
  assert.equal(state.session, 'stopping');
  assert.deepEqual(state.sensorStatus, ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(state.pitch, telemetry.pitch_deg);

  device.telemetry_stale = true;
  state = await dashboard.handle({ kind: 'tick' });
  assert.deepEqual(state.sensorStatus, ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(state.pitch, telemetry.pitch_deg);

  device.telemetry = { ...telemetry, session_id: 'spt_previous' };
  state = await dashboard.handle({ kind: 'tick' });
  assert.deepEqual(state.sensorStatus, []);
  assert.equal(state.pitch, null);

  device.state = { state: 'IDLE', t_mono_us: 7000000, idle_sample: idleSample };
  state = await dashboard.handle({ kind: 'tick' });
  assert.equal(state.session, 'idle');
  assert.deepEqual(state.sensorStatus, ['ok', 'ok', 'missing', 'ok']);
  assert.deepEqual(state.pitch, idleSample.pitch_deg);
});

test('manual vibration sends one bounded pulse and confirms the device acknowledgement', async () => {
  const sent = [];
  const dashboard = new BackendDashboard({ deviceId: 'esp32_01', api: {
    async device() { return { connection: 'online', state: { state: 'IDLE', config: { vibration_supported: true } } }; },
    async sessions() { return { items: [] }; },
    async references() { return { items: [] }; },
    async send(deviceId, command, fields) { sent.push({ deviceId, command, fields }); },
    async command() { return { status: 'applied', payload: { command: 'TEST_VIBRATION' } }; }
  } });
  const connected = await dashboard.handle({ kind: 'tick' });
  assert.equal(connected.vibrationSupported, true);
  const tested = await dashboard.handle({ kind: 'command', command: 'TEST_VIBRATION' });
  assert.deepEqual(sent, [{ deviceId: 'esp32_01', command: 'TEST_VIBRATION', fields: { duration_ms: 200 } }]);
  assert.match(tested.notice, /ESP32 đã xác nhận/);
  assert.equal(tested.pending, null);
});
