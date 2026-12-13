// Chạy với dashboard demo, connected + simulator exercise, hoặc diagnostic + một MPU thật.
// Có thể đặt CHROME_PATH và SPT_DASHBOARD_ORIGIN khi dùng cài đặt khác.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const repositoryRoot = path.resolve(__dirname, '../..');
const screenshotDirectory = path.join(repositoryRoot, '.runtime/dashboard-review');
const dashboardOrigin = process.env.SPT_DASHBOARD_ORIGIN || 'http://127.0.0.1:1881';
const chromePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');

(async function () {
  await fs.mkdir(screenshotDirectory, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-ui-browser-'));
  const browser = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    ...(process.env.SPT_CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    '--user-data-dir=' + profile, 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let socket;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let logs = '';
      const timeout = setTimeout(() => reject(Error('Chrome timeout')), 15000);
      browser.stderr.on('data', chunk => {
        logs += chunk;
        const match = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
      browser.on('error', reject);
    });
    const origin = endpoint.replace('ws:', 'http:').split('/devtools/')[0];
    const pages = await (await fetch(origin + '/json/list')).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    let nextId = 0;
    const pending = new Map();
    const errors = [];
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const request = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(request.timeout);
        if (message.error) request.reject(Error(JSON.stringify(message.error)));
        else request.resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        errors.push(message.params.exceptionDetails.text);
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        errors.push(JSON.stringify(message.params.args));
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails));
      return response.result.value;
    };
    const waitFor = async expression => {
      await evaluate(`new Promise((resolve,reject)=>{const deadline=Date.now()+15000;const interval=setInterval(()=>{let ready=false;try{ready=!!(${expression})}catch(_){}if(ready){clearInterval(interval);resolve(true)}else if(Date.now()>deadline){clearInterval(interval);reject(Error('Condition timed out: '+${JSON.stringify(expression)}))}},100)})`);
    };
    const screenshot = async filename => {
      await evaluate("Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})))");
      const response = await send('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(path.join(screenshotDirectory, filename), Buffer.from(response.data, 'base64'));
    };
    const openHistorySession = async () => {
      const title = await evaluate("document.querySelector('.history-row .session-main b').textContent");
      assert.match(title, /^\d{2}:\d{2}( ngày \d{2}\/\d{2}\/\d{4})? - \d{2}:\d{2} ngày \d{2}\/\d{2}\/\d{4}$/);
      await evaluate("document.querySelector('.history-row').click()");
      await waitFor("document.querySelector('.history-row[aria-expanded=true] + .history-detail .history-facts')!==null");
      assert.equal(await evaluate("document.querySelector('.history-row[aria-expanded=true] .session-main b').textContent"), title);
    };
    const saveTargetPosture = async () => {
      await waitFor("document.querySelector('.seated-confirmation input:not(:disabled)') !== null");
      assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"), true);
      await evaluate("document.querySelector('.seated-confirmation input').click()");
      await waitFor("document.querySelector('.seated-capture:not(:disabled)') !== null");
      await evaluate("document.querySelector('.seated-capture').click()");
    };
    const seedDemoReference = async () => {
      const reference = { pitch: [0, 0, 0, 0], timestamp: Date.now(), geometryRev: 0, calibrationRev: 0 };
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.setItem('spt.demo.reference.v1', ${JSON.stringify(JSON.stringify(reference))});`
      });
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1150, deviceScaleFactor: 1, mobile: false });
    if (process.env.SPT_DASHBOARD_MODE === 'auth-layout') {
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('.account-auth input[type=email]')!==null");
      const centered="(()=>{const r=document.querySelector('.auth-content').getBoundingClientRect();return Math.abs((r.left+r.right)/2-innerWidth/2)<3 && r.left>=0 && r.right<=innerWidth && document.querySelector('.auth-identity')===null})()";
      assert.equal(await evaluate(centered),true);
      await screenshot('auth-centered-desktop.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await evaluate("document.querySelector('.auth-switch button:nth-child(2)').click()");
      await waitFor("document.querySelector('#account-auth-title')?.textContent==='Tạo tài khoản'");
      assert.equal(await evaluate(centered),true);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      await screenshot('auth-centered-mobile.png');
      console.log('Centered login and registration layout passed.');return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'vibration-evidence') {
      const {DemoSession}=require('../../backend/analytics/demo-session');
      const sessions=[];
      for(let index=0;index<2;index++){
        const start=Date.now()-(2-index)*3600000,recorder=new DemoSession({id:'evidence_'+index,start,reference:[0,0,0,0],simulateVibration:true});
        for(let ms=0;ms<=90000;ms+=200)recorder.record({t:start+ms,pitch:ms<65000?[30,22,15,5]:[8,6,3,1]});
        sessions.push(recorder.finish(start+90000));
      }
      await send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('spt.demo.reference.v1',${JSON.stringify(JSON.stringify({pitch:[0,0,0,0],timestamp:Date.now(),geometryRev:0,calibrationRev:0}))});localStorage.setItem('spt.demo.sessions.v1',${JSON.stringify(JSON.stringify(sessions))});}catch(_){}`});
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const feedback={overview:'Các vùng lưng thay đổi khác nhau so với mốc đã lưu.',attention:[
          {title:'So sánh các vùng lưng',text:'Lưng trên lệch so với mốc nhiều hơn các vùng còn lại.',chart:{id:'regions',label:'So sánh các vùng lưng'},evidence:[0,1,2,3].map(index=>({id:'referenceDeviation'+index,label:['Lưng trên','Giữa lưng phía trên','Giữa lưng phía dưới','Lưng dưới'][index]+' · mức lệch trung bình so với tư thế chuẩn đã lưu',value:[16.7,11.1,5.1,1.8][index],unit:'°'}))},
          {title:'Dáng ngồi thay đổi qua các phiên',text:'Lưng trên xa mốc hơn, còn lưng dưới gần mốc hơn so với phiên đầu.',chart:{id:'angles',label:'Dáng ngồi thay đổi qua các phiên'},evidence:[0,1,2,3].map(index=>({id:'postureRegionChange'+index,label:['Lưng trên','Giữa lưng phía trên','Giữa lưng phía dưới','Lưng dưới'][index]+' · phiên gần nhất so với phiên đầu cùng mốc',value:[12.6,9.9,5.1,-0.4][index],unit:'°'}))}],reminders:[]};
        void send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({status:'ready',feedback})).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/insights',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelectorAll('.trend-ai-evidence dd').length===8");
      const fits="[...document.querySelectorAll('.trend-ai-evidence>div')].every(row=>{const label=row.querySelector('dt').getBoundingClientRect(),value=row.querySelector('dd').getBoundingClientRect();return value.left-label.right>=16 && value.right<=row.getBoundingClientRect().right && getComputedStyle(row.querySelector('dd')).whiteSpace==='nowrap'})";
      assert.equal(await evaluate(fits),true);
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('evidence-clear-desktop.png');
      await evaluate("(()=>{const select=document.querySelector('.trend-event-select select');select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('#trend-vibration .trend-svg-wrap svg path')!==null");
      await evaluate("document.querySelector('#trend-vibration').scrollIntoView()");await screenshot('vibration-demo-evidence.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");
      await screenshot('evidence-clear-mobile.png');
      assert.equal(await evaluate(fits),true);assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      await screenshot('evidence-clear-mobile.png');assert.deepEqual(errors,[]);
      console.log('Vibration Demo data and readable evidence layout passed on desktop and mobile.');return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'demo-calibration') {
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.setItem('spt.demo.reference.v1', '{"pitch":[null,0,0,0]}');`
      });
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.calibration-next')!==null");
      await evaluate("localStorage.removeItem('spt.demo.reference.v1')");
      assert.equal(await evaluate("document.querySelector('.live-workspace, .monitor-chart, .demo-f04-preview, .live-summary')===null"),true,'Demo must finish calibration before showing measurement panels');
      for(let index=0;index<3;index++){await waitFor(`document.querySelector('.calibration-step-panel')?.dataset.step==='${index}'`);await evaluate("document.querySelector('.calibration-next').click()");}
      await waitFor("document.querySelector('.calibration-model-stage canvas')!==null");
      const setDemoAngle = value => evaluate(`(()=>{const input=document.querySelector('.demo-calibration-inputs input');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      for (const value of ['', '91']) {
        await setDemoAngle(value);
        assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"), true);
        assert.equal(await evaluate("document.querySelector('.calibration-confirm input').disabled"), true);
        assert.equal(await evaluate("document.querySelector('.calibration-save-success') === null && localStorage.getItem('spt.demo.reference.v1') === null"), true);
      }
      await setDemoAngle('25');
      await waitFor("document.querySelector('.calibration-readings strong')?.textContent==='25.0°'");
      await evaluate("document.querySelector('.calibration-confirm input').click()");
      await waitFor("document.querySelector('.seated-capture:not(:disabled)')!==null");
      await evaluate("document.querySelector('.seated-capture').click()");
      await waitFor("document.querySelector('.calibration-save-success')!==null");
      assert.equal(await evaluate("JSON.parse(localStorage.getItem('spt.demo.reference.v1')).pitch[0]"),25);
      assert.equal(await evaluate("document.querySelector('.live-workspace')===null"),true,'Wait for confirmation before showing measurement panels');
      await evaluate("document.querySelector('.calibration-finish').click()");
      await waitFor("document.querySelector('.personal-comparison')!==null && document.querySelector('.calibration-edit')!==null");
      await waitFor("document.querySelector('.demo-f04-preview .trends-panel')!==null");
      assert.equal(await evaluate("document.querySelector('.reference-controls, .panel-expand-button')===null"),true);
      assert.equal(await evaluate("(()=>{const panel=document.querySelector('.live-details').getBoundingClientRect(),card=document.querySelector('.live-insight').getBoundingClientRect();return panel.bottom-card.bottom<32 && card.height<180})()"),true,'The insight card stays compact and aligns with the bottom of the sensor panel');
      await evaluate("document.querySelector('.calibration-edit').click()");
      await waitFor("document.querySelector('.calibration-step-panel')?.dataset.step==='0'");
      assert.deepEqual(errors,[]);
      console.log('Demo calibration: guided steps, editable simulated MPU angles, 3D, local baseline and recalibration passed.');return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'history-layout') {
      const start=Date.UTC(2026,11,5,6,56);
      const angleStats = means => means.map(mean => ({ mean_deg:mean, min_deg:mean-1, max_deg:mean+1 }));
      const sessions=[0,1].map(index=>({session_id:`history_${index}`,started_at_ms:start-index*86400000,
        ended_at_ms:start-index*86400000+69000,status:'stopped',storage_status:'saved',diagnostic_only:index===0,mode:'measurement_only',
        summary:{elapsed_ms:69000,valid_measurement_ms:11000,invalid_ms:58000,
          angle_stats:{pitch:angleStats([25.5,12,15,7.9]),relative:angleStats([13.5,-3,7.1])}}}));
      const samples=Array.from({length:12},(_,i)=>({t_mono_us:i*1000000,sample_seq:i+1,sample_seq_first:i+1,
        pitch_deg:[25.5+Math.sin(i)*3,12+Math.sin(i/2),15+Math.cos(i/2),7.9]}));
      const gap={event_id:'missing_data',type:'data_gap',started_at_mono_us:11000000,ended_at_mono_us:69000000,duration_ms:58000};
      const detailReads=[];
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);
        if(message.method!=='Fetch.requestPaused')return;
        const {requestId,request}=message.params;
        const route=new URL(request.url).pathname.split('/api/v1')[1];
        const session=sessions.find(item=>route===`/sessions/${item.session_id}`);
        let body={items:[],next_cursor:null};
        if(route==='/account/me')body={uid:'history_user',email:'history@example.test',has_history:true,devices:[]};
        if(route==='/account/notifications')body={items:[],unread_count:0};
        if(route==='/sessions')body={items:sessions,next_cursor:null};
        if(session){detailReads.push(session.session_id);body={meta:session,summary:session.summary,
          config_snapshot:{calibration_rev:'imu_pitch_v1',distances_mm:session.diagnostic_only?null:[65,75,80]}};}
        if(route.endsWith('/keyframes'))body={items:samples,next_cursor:null};
        if(route.endsWith('/events'))body={items:[gap],next_cursor:null};
        void send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/account/api/v1/*',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/history'});
      await waitFor("document.querySelectorAll('.history-row').length===2");
      assert.equal(await evaluate("document.querySelector('#history-title').textContent"),'Lịch sử');
      assert.equal(await evaluate("document.querySelector('.v-navigation-drawer a[href=\"/spt/history\"]').textContent.trim()"),'Lịch sử');
      assert.equal(await evaluate("document.querySelector('.history-page > .history-toolbar .history-count').textContent"),'2 phiên');
      assert.equal(await evaluate("document.querySelector('.history-page > .history-content > .history-list')!==null"),true);
      assert.deepEqual(detailReads,[]);
      await openHistorySession();
      assert.match(await evaluate("document.querySelector('.history-measurement').textContent"),/kiểm tra hoạt động của cảm biến/);
      await evaluate("document.querySelector('#history-toggle-history_0').click()");
      await waitFor("document.querySelector('.history-detail')===null");
      await evaluate("document.querySelector('#history-toggle-history_0').click()");
      await waitFor("document.querySelector('#history-detail-history_0 .history-facts')!==null");
      assert.deepEqual(detailReads,['history_0']);
      await evaluate("document.querySelector('#history-toggle-history_1').click()");
      await waitFor("document.querySelector('#history-detail-history_1 .history-facts')!==null");
      assert.equal(await evaluate("document.querySelectorAll('.history-detail').length"),1);
      const measurement=await evaluate("document.querySelector('.history-measurement').textContent");
      assert.match(measurement,/chỉ ghi lại góc đo/);
      assert.match(measurement,/65 \/ 75 \/ 80 mm/);
      assert.doesNotMatch(measurement,/imu_pitch_v1/);
      assert.equal(await evaluate("document.querySelectorAll('.history-plot path[d*=\" L \"]').length"),4);
      const bandWidth=await evaluate("Number(document.querySelector('.history-gap-band').getAttribute('width'))");
      assert.ok(Math.abs(bandWidth-600*58/69)<0.01);
      for(const width of [1440,375]){
        await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});
        await waitFor(`innerWidth===${width}`);
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
        assert.equal(await evaluate("document.querySelector('.history-detail').parentElement.querySelector('.history-row').getAttribute('aria-expanded')"),'true');
        const [duration,valid]=await evaluate("[...document.querySelectorAll('.history-entry--open .session-time')].map(el=>el.getBoundingClientRect().toJSON())");
        assert.ok(Math.abs(duration.top-valid.top)<1 && valid.left>=duration.right && valid.width>60,
          `Session metrics should align at ${width}px, got ${JSON.stringify([duration,valid])}`);
        await evaluate('window.scrollTo(0,0)');
        assert.equal(await evaluate('document.scrollingElement.scrollHeight<=innerHeight'),true,`The outer page should not scroll at ${width}px`);
        await screenshot(`history-layout-${width}.png`);
      }
      await evaluate("(()=>{const input=document.querySelector('.history-filters input');input.value='2026-12-05';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelectorAll('.history-row').length===1 && document.querySelector('.history-detail')===null");
      const panelHeight=await evaluate("document.querySelector('.history-page').getBoundingClientRect().height");
      assert.equal(await evaluate("document.querySelector('.history-content').offsetWidth-document.querySelector('.history-content').clientWidth"),0);
      await evaluate("document.querySelector('.history-row').click()");
      await waitFor("document.querySelector('.history-detail .history-facts')!==null");
      assert.equal(await evaluate(`(() => {
        const body=document.querySelector('.history-content');
        const entry=document.querySelector('.history-entry');
        return body.scrollHeight>body.clientHeight && body.offsetWidth-body.clientWidth>=10 &&
          entry.getBoundingClientRect().right<body.getBoundingClientRect().left+body.clientWidth;
      })()`),true,'A single expanded session should have a scrollbar outside its card');
      assert.equal(await evaluate("document.querySelector('.history-page').getBoundingClientRect().height"),panelHeight);
      await evaluate("document.querySelector('.history-row').click()");
      await evaluate("(()=>{const input=document.querySelector('.history-filters input');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()");
      for(let index=2;index<12;index++){
        const started=start+index*86400000;
        sessions.push({...sessions[1],session_id:`history_${index}`,started_at_ms:started,ended_at_ms:started+69000});
      }
      await waitFor("document.querySelectorAll('.history-row').length===12");
      assert.equal(await evaluate("document.querySelector('.history-row').id"),'history-toggle-history_11');
      assert.equal(await evaluate("document.querySelector('.history-page').getBoundingClientRect().height"),panelHeight);
      assert.equal(await evaluate(`(() => {
        const body=document.querySelector('.history-content');
        const header=document.querySelector('.history-toolbar');
        const top=header.getBoundingClientRect().top;
        body.scrollTop=body.scrollHeight;
        return body.scrollTop>0 && header.getBoundingClientRect().top===top;
      })()`),true,'Overflow should scroll inside the panel and keep its header in place');
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:850,deviceScaleFactor:1,mobile:false});
      await waitFor('innerWidth===1440');
      await evaluate('window.scrollTo(0,0)');
      const thumb=await evaluate(`(() => {
        const body=document.querySelector('.history-content');
        body.scrollTop=0;
        const bounds=body.getBoundingClientRect();
        return {x:Math.floor(bounds.right-(body.offsetWidth-body.clientWidth)/2),y:Math.floor(bounds.top+20)};
      })()`);
      await screenshot('history-scrollbar-desktop.png');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...thumb});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',...thumb,button:'left',buttons:1,clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:thumb.x,y:thumb.y+100,button:'left',buttons:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:thumb.x,y:thumb.y+100,button:'left',clickCount:1});
      await waitFor("document.querySelector('.history-content').scrollTop>0");
      await send('Emulation.setDeviceMetricsOverride',{width:1280,height:614,deviceScaleFactor:1,mobile:false});
      await waitFor('innerHeight===614');
      assert.equal(await evaluate('document.scrollingElement.scrollHeight<=innerHeight'),true,'The outer page should fit a shorter viewport');
      assert.deepEqual(errors,[]);
      console.log('History layout, inline expand and collapse, cached detail, date filters, sidebar label and mobile passed.');return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'admin-setup') {
      let setupComplete=true, trendReads=0;
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const {requestId,request}=message.params,path=new URL(request.url).pathname.split('/api/v1')[1];
        if(path==='/reports/trends')trendReads++;
        const body=path==='/account/me'?{uid:setupComplete?'completed_user':'new_admin',email:'setup@example.test',role:setupComplete?'user':'admin',setup_complete:setupComplete,devices:[],preferences:{enabled:false,threshold_deg:15,hold_seconds:180},usb_pairing:false,usb_paired:false}:path==='/account/notifications'?{items:[],unread_count:0}:{items:[],next_cursor:null};
        void send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/account/api/v1/*',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('.setup-intro')===null && document.querySelector('.live-workspace')!==null");
      assert.equal(await evaluate("document.querySelector('.account-shell')===null"),true);
      assert.equal(await evaluate("document.querySelector('.start-session').disabled"),true);
      assert.equal(await evaluate("document.querySelector('.trends-panel')===null"),true);
      await send('Page.reload');
      await waitFor("document.querySelector('.live-workspace')!==null");
      await send('Page.navigate',{url:dashboardOrigin+'/spt/progress'});
      await waitFor("document.querySelector('.trends-panel .trend-empty')!==null");
      assert.equal(await evaluate("document.querySelector('#posture-analysis-title').textContent"),'Phân tích các phiên đã lưu');
      assert.equal(await evaluate("document.querySelector('.trends-panel .trend-error')===null"),true);
      assert.equal(trendReads,0,'No report request should contain an empty device id');
      await send('Page.navigate',{url:dashboardOrigin+'/spt/settings'});
      await waitFor("document.querySelector('.settings-email-panel')!==null");
      for (const width of [1440,390]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
        await waitFor(`innerWidth===${width}`);
        assert.equal(await evaluate(`(() => {
          const pairing = document.querySelector('.settings-pairing-panel').getBoundingClientRect();
          const email = document.querySelector('.settings-email-panel').getBoundingClientRect();
          return Math.abs(pairing.left-email.left)<1 && Math.abs(pairing.right-email.right)<1;
        })()`),true,`Settings panels should align at ${width}px`);
      }
      setupComplete=false;
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('.setup-intro')!==null");
      assert.equal(await evaluate("document.querySelector('.admin-skip-setup')===null"),true);
      assert.deepEqual(errors,[]);
      console.log('Saved account setup opens Dashboard after reload and other accounts still see onboarding.');return;
    }
    if (['calibration','account-insights'].includes(process.env.SPT_DASHBOARD_MODE)) {
      const testInsights=process.env.SPT_DASHBOARD_MODE==='account-insights';
      const deviceId='esp32_calibration_ui', commands=[], captures=[];
      const emptyReport=await require('../../backend/analytics/preview').previewReport({sessions:[],filters:{preset:'7d'}});
      const aiRequests=[];
      let overviewReport=emptyReport;
      let linked=false, historyReads=0, hasHistory=false, serveLive=true, usbPairing=false;
      const historyQueries=[];
      const savedSession={session_id:'old_session',device_id:'previous_esp32',started_at_ms:Date.now()-120000,
        ended_at_ms:Date.now()-60000,status:'stopped',storage_status:'saved'};
      let livePitch=[12,8,-6,2], quality=['OK','OK','OK','OK'], reference=null, capturingAt=null, liveOnlyPitch=null;
      if(testInsights){
        linked=true;
        reference={reference_rev:'personal_1',device_id:deviceId,posture:'seated',pitch_deg:livePitch,relative_deg:[4,14,-8],captured_at_unix_ms:Date.now(),calibration_rev:'c1',geometry_rev:'g1',tolerance_deg:10};
        const {history,record}=require('../backend/analytics-fixtures');
        const {api}=await history([record('account_session')]);
        overviewReport=await api.report({device_id:'esp32_01',preset:'7d',grouping:'session',completed_only:'1'});
      }
      const calibration=()=>{
        const elapsed=capturingAt===null?0:Date.now()-capturingAt;
        if(capturingAt!==null&&elapsed>=5000){reference={reference_rev:'personal_'+captures.length,device_id:deviceId,posture:'seated',pitch_deg:[...livePitch],relative_deg:[4,14,-8],captured_at_unix_ms:Date.now(),calibration_rev:'c1',geometry_rev:'g1',tolerance_deg:10};capturingAt=null;}
        return {reference,ready:!!reference,capture:capturingAt===null?(reference?{status:'saved',stable_ms:5000,required_ms:5000}:null):{status:'stabilizing',stable_ms:elapsed,required_ms:5000}};
      };
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const {requestId,request}=message.params,path=new URL(request.url).pathname.split('/api/v1')[1];let body;
        if(path===`/devices/${deviceId}/live`){
          if(!serveLive){void send('Fetch.fulfillRequest',{requestId,responseCode:204}).catch(()=>{});return;}
          const pitch=liveOnlyPitch||livePitch;
          const frame={device_id:deviceId,boot_id:'boot1',config_rev:'cfg1',geometry_rev:'g1',calibration_rev:'c1',sample_seq:Date.now(),pitch_deg:pitch,
            relative_deg:pitch.slice(0,3).map((v,i)=>Number.isFinite(v)&&Number.isFinite(pitch[i+1])?v-pitch[i+1]:null),sensor_quality:quality,received_at_ms:Date.now()};
          void send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/event-stream'}],body:Buffer.from('event: pose\ndata: '+JSON.stringify(frame)+'\n\n').toString('base64')}).catch(()=>{});return;
        }
        if(path==='/account/me')body={uid:'calibration_ui',email:'calibration@example.test',devices:linked?[deviceId]:[],preferences:{enabled:false,threshold_deg:15,hold_seconds:180},mail_configured:false,has_history:hasHistory&&!linked,usb_pairing:usbPairing,usb_paired:usbPairing&&linked};
        else if(path==='/account/claim'||path==='/account/claim-usb'){linked=true;body={device_id:deviceId};}
        else if(path==='/account/notifications')body={items:[],unread_count:0};
        else if(path==='/reports/trends')body={...overviewReport,deviceId,source:'real',preview:false};
        else if(testInsights&&path==='/reports/trends/insights'){
          const input=JSON.parse(request.postData);
          aiRequests.push(input);
          if(input.jobId==='lost'){
            const error={code:'AI_JOB_NOT_FOUND',message:'Lượt đánh giá đã hết hạn.'};
            void send('Fetch.fulfillRequest',{requestId,responseCode:404,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({error})).toString('base64')}).catch(()=>{});
            return;
          }
          body=aiRequests.length===5?{status:'failed',error:{code:'AI_TIMEOUT',message:'AI phản hồi chậm.'}}:
            input.jobId?{status:'ready',feedback:{overview:'Đã nhận xét các phiên đã lưu.',attention:[],reminders:[]}}:
            {status:'processing',jobId:aiRequests.length===1?'lost':'current',pollAfter:1};
        }
        else if(path===`/devices/${deviceId}`){const time=Date.now()*1000;body={device_id:deviceId,connection:'online',last_state_at_ms:Date.now(),state:{state:'IDLE',boot_id:'boot1',t_mono_us:time,config:{config_rev:'cfg1',calibration_rev:'c1',geometry_rev:'g1',diagnostic_only:true,mounting_confirmed:false,reference_supported:false,reference_rev:null,reference:null,distances_mm:null},idle_sample:{t_mono_us:time,pitch_deg:livePitch,relative_deg:[4,14,-8],sensor_quality:quality}},pending_command_id:null};}
        else if(path===`/devices/${deviceId}/calibration`){if(request.method==='POST'){captures.push(JSON.parse(request.postData));capturingAt=Date.now();}body=calibration();}
        else if(path===`/devices/${deviceId}/commands`){const input=JSON.parse(request.postData);commands.push(input);body={command_id:input.command_id,status:'applied',payload:{command:input.command}};}
        else if(path.startsWith('/commands/'))body={status:'applied',payload:{command:'START'}};
        else if(path==='/sessions'){historyReads++;historyQueries.push(new URL(request.url).searchParams.get('device_id'));body={items:hasHistory?[savedSession]:[],next_cursor:null};}
        else if(path==='/sessions/old_session')body={meta:savedSession,summary:null,final:null};
        else if(path.startsWith('/sessions/old_session/')||path.endsWith('/references')||path==='/account/alerts')body={items:[],next_cursor:null};
        else {body={error:{message:'Unexpected mock route: '+path}};}
        void send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/account/api/v1/*',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+(testInsights?'/spt/progress':'/spt/dashboard')});
      if(testInsights){
        await waitFor("document.querySelector('#posture-analysis .trend-ai-overview, #posture-analysis [role=alert]')!==null");
        assert.equal(await evaluate("document.querySelector('#posture-analysis .trend-ai-overview')?.textContent"),'Đã nhận xét các phiên đã lưu.');
        assert.deepEqual(aiRequests.map(input=>input.jobId),[undefined,'lost',undefined,'current']);
        assert.ok(aiRequests.every(input=>input.filters.device_id===deviceId&&!input.preview));
        await evaluate("document.querySelector('.trend-refresh').click()");
        await waitFor("document.querySelector('#trend-insights [role=alert]')!==null");
        assert.equal(aiRequests[4].retry,true);
        assert.equal(await evaluate("document.querySelector('#trend-insights .trend-ai-overview')"),null);
        assert.ok(await evaluate("document.querySelector('#trend-insights .trend-insights p')?.textContent.length>0"));
        await send('Page.navigate',{url:dashboardOrigin+'/spt/progress'});
        await waitFor("location.pathname==='/spt/progress' && document.querySelector('#posture-analysis .trends-panel')!==null");
        assert.deepEqual(errors,[]);
        console.log('Account Progress recovered an expired AI job with the original device filters.');return;
      }
      await waitFor("document.querySelector('.setup-intro')!==null");
      const setupOnly = "document.querySelector('.live-workspace, .live-summary, .personal-comparison, .trends-panel, .history-row, .account-alerts')===null && getComputedStyle(document.querySelector('.v-navigation-drawer')).display==='none'";
      assert.equal(await evaluate(setupOnly),true);
      await screenshot('setup-pairing-desktop.png');
      await evaluate("(()=>{const input=document.querySelector('.account-form input');input.value='test-pairing-code';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.account-form button[type=submit]').click()})()");
      const wizardVisible="document.querySelector('.calibration-step-panel')!==null";
      const openWizardPreview=async()=>{
        await waitFor(wizardVisible);
        for(let step=0;step<3;step++){
          await waitFor(`document.querySelector('.calibration-step-panel')?.dataset.step==='${step}'`);
          await evaluate("document.querySelector('.calibration-next').click()");
        }
        await waitFor("document.querySelector('.calibration-modal')!==null");
        await waitFor("document.querySelector('.calibration-model-stage canvas')!==null || document.querySelector('.posture-3d-error')!==null");
        assert.equal(await evaluate("document.querySelector('.posture-3d-error')===null"),true,'3D should render successfully');
      };
      assert.equal(await evaluate(setupOnly),true);
      for(const page of ['history','progress','settings']){
        await send('Page.navigate',{url:dashboardOrigin+'/spt/'+page});
        await waitFor(wizardVisible);
        assert.equal(await evaluate(setupOnly),true);
      }
      assert.equal(historyReads,0,'Setup must not fetch measurement history');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await screenshot('setup-calibration-mobile.png');
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1150,deviceScaleFactor:1,mobile:false});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor(wizardVisible);
      await screenshot('calibration-step-one-desktop.png');
      assert.equal(await evaluate("document.querySelectorAll('.setup-step-done .mdi-check').length"),2,'All completed steps use the same tick');
      await openWizardPreview();
      assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"),true);
      assert.equal(await evaluate("document.querySelector('.calibration-modal').textContent.includes('Xem tư thế & lưu mốc')"),true);
      await waitFor("document.querySelector('.calibration-readings strong')?.textContent==='12.0\u00b0'");
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.calibration-readings strong')].map(e=>e.textContent)"),['12.0\u00b0','8.0\u00b0','-6.0\u00b0','2.0\u00b0']);
      const layoutFits="(()=>{const dialog=document.querySelector('.calibration-modal').getBoundingClientRect(),model=document.querySelector('.calibration-model-stage').getBoundingClientRect(),small=document.querySelector('.calibration-2d').getBoundingClientRect();return dialog.left>=0&&dialog.right<=innerWidth+1&&dialog.top>=0&&dialog.bottom<=innerHeight+1&&model.height>250&&small.top>=model.bottom&&small.width<model.width})()";
      assert.equal(await evaluate(layoutFits),true);
      await screenshot('calibration-3d-desktop.png');
      const initialPath=await evaluate("document.querySelector('.calibration-2d .livepath').getAttribute('d')");
      const liveStarted=Date.now();liveOnlyPitch=[28,8,-6,2];
      await waitFor("document.querySelector('.calibration-readings strong').textContent==='28.0\u00b0'");
      assert.ok(Date.now()-liveStarted<800,'Stream must update the model without waiting for a REST poll');
      liveOnlyPitch=null;
      livePitch=[22,8,-6,2];
      await waitFor("document.querySelector('.calibration-readings strong').textContent==='22.0\u00b0'");
      assert.notEqual(await evaluate("document.querySelector('.calibration-2d .livepath').getAttribute('d')"),initialPath);
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab'});
      assert.equal(await evaluate("document.querySelector('.calibration-modal').contains(document.activeElement)"),true);
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
      await waitFor("document.querySelector('.calibration-modal')===null");
      assert.notEqual(await evaluate("document.body.style.overflow"),'hidden');
      await evaluate("document.querySelector('.calibration-open').click()");
      await waitFor("document.querySelector('.calibration-model-stage canvas')!==null");
      livePitch=[12,8,-6,2];
      await waitFor("document.querySelector('.calibration-readings strong').textContent==='12.0\u00b0'");
      await saveTargetPosture();
      await waitFor("document.querySelector('.seated-capture-progress progress')!==null");
      assert.equal(await evaluate("document.querySelector('.calibration-confirm .mdi-check')!==null"),true);
      await screenshot('calibration-capturing-desktop.png');
      await waitFor("document.querySelector('.calibration-save-success')!==null");
      assert.deepEqual(captures,[{guided_confirmation:true,tolerance_deg:10}]);
      await screenshot('calibration-3d-saved-desktop.png');
      await evaluate("document.querySelector('.calibration-finish').click()");
      await waitFor("document.querySelector('.calibration-modal')===null");
      assert.equal(await evaluate("document.querySelector('.setup-intro')===null"),true);
      assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.v-navigation-drawer')).display"),'none');
      assert.equal(await evaluate("document.querySelector('.live-workspace')!==null"),true);
      await send('Page.reload');
      await waitFor("document.querySelector('.personal-comparison')!==null");
      assert.equal(await evaluate("document.querySelectorAll('.panel-expand-button').length"),0,'Non-chart overview panels must not have expand controls');
      const mainChartDrawn="document.querySelectorAll('.monitor-chart .timeline path').length>0 && [...document.querySelectorAll('.monitor-chart .timeline path')].every(path=>path.getAttribute('d').includes('L') && !/NaN|Infinity/.test(path.getAttribute('d')))";
      await waitFor(mainChartDrawn);
      assert.ok(await evaluate("parseInt(document.querySelector('.monitor-samples').textContent)>1"),'Main chart counts the live MPU buffer in IDLE');
      assert.equal(await evaluate("[...document.querySelectorAll('.monitor-chart .chart-axis span')].every(span=>/^\\d{2}:\\d{2}:\\d{2}$/.test(span.textContent))"),true);
      assert.equal(await evaluate("document.querySelectorAll('.monitor-chart .timeline path').length"),4);
      await evaluate("document.querySelectorAll('.monitor-tabs button')[1].click()");
      await waitFor(mainChartDrawn);
      assert.equal(await evaluate("document.querySelectorAll('.monitor-chart .timeline path').length"),3);
      const relativePath=await evaluate("document.querySelector('.monitor-chart .timeline path').getAttribute('d')");
      liveOnlyPitch=[28,18,-16,12];
      await waitFor("document.querySelector('.monitor-reading strong').textContent.includes('28.0')");
      assert.notEqual(await evaluate("document.querySelector('.monitor-chart .timeline path').getAttribute('d')"),relativePath,'Relative charts follow SSE while REST angles stay unchanged');
      await evaluate("document.querySelector('.chart-expand-button').click()");
      await waitFor("document.querySelector('.chart-expanded')!==null");
      assert.equal(await evaluate(mainChartDrawn),true);
      assert.equal(await evaluate("document.querySelectorAll('.chart-expanded .chart-axis span').length"),5);
      await screenshot('live-relative-charts-expanded.png');
      await evaluate("document.querySelector('.chart-expand-button').click()");
      await evaluate("document.querySelectorAll('.monitor-tabs button')[0].click()");
      await waitFor(mainChartDrawn);
      await evaluate("document.querySelector('.monitor-chart').scrollIntoView({block:'center'})");
      await screenshot('live-main-chart-idle-desktop.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      assert.equal(await evaluate(mainChartDrawn),true);
      await evaluate("document.querySelector('.monitor-chart').scrollIntoView({block:'start',behavior:'instant'})");
      await screenshot('live-main-chart-idle-mobile.png');
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,JSON.stringify(await evaluate("[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().width>innerWidth).slice(-10).map(e=>({class:e.className?.baseVal||e.className,width:e.getBoundingClientRect().width}))")));
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1150,deviceScaleFactor:1,mobile:false});
      await evaluate("window.scrollTo(0,0)");
      await evaluate("[...document.querySelectorAll('.posture-view-tabs button')].find(button=>button.textContent.includes('3D')).click()");
      await waitFor("document.querySelectorAll('.sensor-mini-chart').length===4 && [...document.querySelectorAll('.sensor-mini-chart path')].every(path=>path.getAttribute('d').includes('L'))");
      assert.equal(commands.length,0,'Idle preview charts must not require starting a measurement session');
      const idleSensorPath=await evaluate("document.querySelector('.sensor-mini-chart path').getAttribute('d')");
      liveOnlyPitch=[38,28,-26,22];
      await waitFor("document.querySelector('.sensor-mini-chart strong').textContent==='38.0\u00b0'");
      assert.notEqual(await evaluate("document.querySelector('.sensor-mini-chart path').getAttribute('d')"),idleSensorPath);
      assert.equal(await evaluate("[...document.querySelectorAll('.sensor-mini-chart path')].every(path=>path.getAttribute('d').includes('L') && !/NaN|Infinity/.test(path.getAttribute('d')))"),true);
      await screenshot('live-mpu-charts-idle-desktop.png');
      await evaluate("document.querySelector('.posture-modal .modal-close').click()");
      quality=['OK','MISSING','OK','OK'];liveOnlyPitch=[38,null,-26,22];
      await waitFor("document.querySelectorAll('.monitor-reading strong')[1].textContent==='\u2014'");
      await evaluate("document.querySelectorAll('.monitor-tabs button')[1].click()");
      await waitFor("(()=>{const paths=[...document.querySelectorAll('.monitor-chart .timeline path')];const endX=path=>Number(path.getAttribute('d').trim().split(/\\s+/).at(-2));return paths.slice(0,2).every(path=>endX(path)<endX(paths[2]))})()");
      assert.equal(await evaluate("document.querySelectorAll('.monitor-chart .timeline path')[2].getAttribute('d').includes('L')"),true,'A missing P2 does not stop the P3-P4 series');
      quality=['OK','OK','OK','OK'];liveOnlyPitch=[28,18,-16,12];
      await waitFor("document.querySelectorAll('.monitor-reading strong')[1].textContent.includes('18.0')");
      await waitFor(mainChartDrawn);
      await waitFor("[...document.querySelectorAll('.monitor-chart .timeline path')].slice(0,2).every(path=>(path.getAttribute('d').match(/ M/g)||[]).length>=2)");
      await evaluate("document.querySelectorAll('.monitor-tabs button')[0].click()");
      liveOnlyPitch=null;
      serveLive=false;
      livePitch=[34,8,-6,2];
      await waitFor("document.querySelector('.personal-comparison--away .personal-deltas strong')?.textContent==='22.0\u00b0'");
      await waitFor(mainChartDrawn);
      await evaluate("document.querySelector('.live-session .start-session').click()");
      await waitFor('true');
      assert.equal(commands.at(-1)?.mode,'measurement_only');
      assert.ok(commands.every(command=>command.command==='START'));
      await send('Page.navigate',{url:dashboardOrigin+'/spt/settings'});
      await waitFor("document.querySelector('.calibration-edit')!==null");
      await evaluate("document.querySelector('.calibration-edit').click()");
      await openWizardPreview();
      quality=['OK','OK','OK','MISSING'];livePitch=[34,8,-6,null];
      await waitFor("document.querySelector('.calibration-readings>div:last-child strong').textContent==='\u2014'");
      assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"),true);
      assert.equal(await evaluate("document.querySelector('.calibration-model-stage canvas')===null"),true);
      quality=['OK','OK','OK','OK'];livePitch=[20,12,-5,4];
      await waitFor("document.querySelector('.calibration-model-stage canvas')!==null");
      await saveTargetPosture();
      await waitFor("document.querySelector('.calibration-save-success')!==null");
      await evaluate("document.querySelector('.calibration-finish').click()");
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/settings'});
      await waitFor("document.querySelector('.calibration-edit')!==null");
      await evaluate("document.querySelector('.calibration-edit').click()");
      await openWizardPreview();
      assert.equal(await evaluate(layoutFits),true);
      await screenshot('calibration-3d-mobile.png');
      await evaluate("document.querySelector('.calibration-close').click()");
      await waitFor("document.querySelector('.calibration-modal')===null");
      assert.notEqual(await evaluate("document.body.style.overflow"),'hidden');
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      assert.deepEqual(errors,[]);
      hasHistory=true;
      await send('Page.navigate',{url:dashboardOrigin+'/spt/history?session=old_session'});
      await waitFor("document.querySelector('.history-row[aria-expanded=true] + .history-detail .history-facts')!==null");
      assert.equal(historyQueries.at(-1),null,'History must list sessions across the account');
      usbPairing=true;
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('.live-workspace')!==null");
      linked=false;
      await waitFor("[...document.querySelectorAll('.account-panel button')].some(button=>button.textContent==='Ghép lại ESP32')");
      await evaluate("[...document.querySelectorAll('.account-panel button')].find(button=>button.textContent==='Ghép lại ESP32').click()");
      await waitFor("document.querySelector('.live-workspace')!==null");
      assert.equal(linked,true);
      linked=false;
      usbPairing=false;
      await send('Page.navigate',{url:dashboardOrigin+'/spt/history?session=old_session'});
      await waitFor("document.querySelector('.history-row[aria-expanded=true] + .history-detail .history-facts')!==null");
      assert.equal(await evaluate("document.querySelector('.setup-intro')===null"),true);
      assert.deepEqual(errors,[]);
      console.log('Personal calibration, pairing and USB reconnect, REST chart fallback, full account History and archived sessions passed.');return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'account') {
      const email = JSON.stringify(process.env.SPT_TEST_ACCOUNT_EMAIL);
      const signupEmail = process.env.SPT_TEST_REGISTRATION_EMAIL || process.env.SPT_TEST_ACCOUNT_EMAIL;
      const password = JSON.stringify(process.env.SPT_TEST_ACCOUNT_PASSWORD);
      const device = JSON.stringify(process.env.SPT_TEST_ACCOUNT_DEVICE);
      const chromeHidden = "[...document.querySelectorAll('.v-app-bar, .v-navigation-drawer')].every(element => getComputedStyle(element).display === 'none')";
      const authFillsViewport = "(() => { const bounds = document.querySelector('.account-shell--guest').getBoundingClientRect(); return bounds.left === 0 && bounds.top === 0 && Math.abs(bounds.width - innerWidth) < 2 && Math.abs(bounds.height - innerHeight) < 2; })()";
      await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
      await waitFor("document.querySelector('.account-auth input[type=email]') !== null");
      assert.equal(await evaluate("document.querySelector('.live-workspace, #tracking-chart, #posture-analysis') === null"), true);
      assert.equal(await evaluate(chromeHidden), true);
      assert.equal(await evaluate(authFillsViewport), true);
      assert.equal(await evaluate(`document.querySelector('.account-auth a[href$="/demo"]') === null`), true);
      await screenshot('auth-login-desktop.png');
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: true });
      await evaluate("document.querySelector('.auth-switch button:nth-child(2)').click()");
      await waitFor("document.querySelector('#account-auth-title')?.textContent === 'Tạo tài khoản'");
      assert.equal(await evaluate("document.querySelector('.auth-form input[type=password]') === null"), true);
      assert.equal(await evaluate(chromeHidden), true);
      assert.equal(await evaluate(authFillsViewport), true);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      await screenshot('auth-registration-mobile.png');
      let registrationRequest;
      const captureRegistration = event => {
        const message = JSON.parse(event.data);
        if (message.method !== 'Fetch.requestPaused') return;
        registrationRequest = JSON.parse(message.params.request.postData);
        void send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200, responseHeaders: [
          { name: 'Content-Type', value: 'application/json' }
        ], body: Buffer.from('{"ok":true}').toString('base64') }).catch(() => {});
      };
      socket.addEventListener('message', captureRegistration);
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/account/register', requestStage: 'Request' }] });
      await evaluate(`(() => {
        const field = document.querySelector('.auth-form input[type=email]');
        field.value = ${JSON.stringify(signupEmail)};
        field.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.auth-submit').click();
      })()`);
      await waitFor("document.querySelector('#account-auth-title')?.textContent === 'Nhập mã xác nhận'");
      assert.deepEqual(registrationRequest, { email: signupEmail });
      assert.equal(await evaluate("document.querySelector('.auth-followup button').disabled"), true);
      assert.equal(await evaluate("location.hash === '' && document.querySelector('.auth-form input[type=password]') === null"), true);
      assert.equal(await evaluate("document.querySelector('.auth-code-input').autocomplete === 'one-time-code'"), true);
      await screenshot('auth-code-mobile.png');
      await send('Fetch.disable');
      socket.removeEventListener('message', captureRegistration);
      await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1150, deviceScaleFactor: 1, mobile: false });
      if (process.env.SPT_TEST_REGISTRATION_CODE) {
        const code = process.env.SPT_TEST_REGISTRATION_CODE;
        const submitCode = value => evaluate(`(() => {
          const field = document.querySelector('.auth-code-input');
          field.value = ${JSON.stringify(value)};
          field.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('.auth-submit').click();
        })()`);
        await submitCode(code === '000000' ? '000001' : '000000');
        await waitFor("document.querySelector('.auth-feedback[role=alert]')?.textContent.includes('Mã xác nhận sai')");
        await submitCode(code);
        await waitFor("document.querySelector('#account-auth-title')?.textContent === 'Đặt mật khẩu'");
        assert.equal(await evaluate("document.querySelector('.auth-form input[readonly]').value"), signupEmail);
        await screenshot('auth-password-desktop.png');
        await evaluate(`(() => {
          for (const field of document.querySelectorAll('.auth-form input[type=password]')) {
            field.value = ${password};
            field.dispatchEvent(new Event('input', { bubbles: true }));
          }
          document.querySelector('.auth-submit').click();
        })()`);
        await waitFor("document.querySelector('#account-auth-title')?.textContent === 'Đã kích hoạt tài khoản'");
        await evaluate("document.querySelector('.auth-standalone').click()");
      } else {
        await evaluate("[...document.querySelectorAll('.auth-followup button')].find(button=>button.textContent==='Về đăng nhập').click()");
      }
      await waitFor("document.querySelector('#account-auth-title')?.textContent === 'Đăng nhập'");
      await evaluate(`(() => {
        for (const [type, value] of [['email', ${email}], ['password', ${password}]]) {
          const field = document.querySelector('.account-auth input[type='+type+']');
          field.value = value;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.querySelector('.account-auth button[type=submit]').click();
      })()`);
      await waitFor("document.querySelector('#app-bar-actions .account-menu-trigger') !== null");
      await waitFor("document.querySelector('#app-bar-actions .notification-trigger') !== null");
      await waitFor("document.querySelector('.live-workspace') !== null");
      assert.equal(await evaluate("document.querySelector('.account-shell--guest') === null"), true);
      assert.equal(await evaluate("document.querySelector('.v-app-bar').getBoundingClientRect().height > 0 && document.querySelector('.v-navigation-drawer').getBoundingClientRect().width > 0"), true);
      assert.equal(await evaluate("document.querySelector('.account-bar, .account-email') === null"), true);
      const openAccountMenu = () => evaluate("document.querySelector('.account-menu-trigger').click()");
      const openNotifications = () => evaluate("document.querySelector('.notification-trigger').click()");
      const notificationFits = `(() => {
        const element = document.querySelector('.notification-panel');
        const panel = element?.getBoundingClientRect();
        const trigger = document.querySelector('.notification-trigger')?.getBoundingClientRect();
        const account = document.querySelector('.account-menu-trigger')?.getBoundingClientRect();
        return panel && Number(getComputedStyle(element.closest('.v-overlay__content')).opacity) >= .99 &&
          panel.width > 0 && panel.left >= 0 && panel.right <= innerWidth + 1 && trigger.right <= account.left + 1;
      })()`;
      await openNotifications();
      await waitFor("document.querySelector('.notification-item') !== null");
      await waitFor(notificationFits);
      await screenshot('notifications-desktop.png');
      await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
      const accountMenuFits = `(() => {
        const panelElement = document.querySelector('.account-menu-panel');
        if (!panelElement) return false;
        const bar = document.querySelector('.v-app-bar').getBoundingClientRect();
        const trigger = document.querySelector('.account-menu-trigger').getBoundingClientRect();
        const panel = panelElement.getBoundingClientRect();
        return Number(getComputedStyle(panelElement.closest('.v-overlay__content')).opacity) >= .99 &&
          bar.right - trigger.right < 32 && trigger.top >= bar.top && trigger.bottom <= bar.bottom &&
          panel.top >= bar.bottom - 2 && panel.left >= 0 && panel.right <= innerWidth + 1;
      })()`;
      await openAccountMenu();
      await waitFor(`document.querySelector('.account-email')?.textContent === ${email}`);
      assert.equal(await evaluate(`document.querySelector('.account-menu-panel select')?.value === ${device}`), true);
      await waitFor(accountMenuFits);
      await screenshot('account-menu-desktop.png');
      await send('Page.navigate', { url: dashboardOrigin + '/spt/settings' });
      await waitFor("document.querySelector('.account-alerts li') !== null");
      const settingsHeadingAbovePanels = `(() => {
        const heading = document.querySelector('.spt .heading');
        const panels = [...document.querySelectorAll('.account-shell .account-panel')];
        return heading?.querySelector('h1')?.textContent === 'Cài đặt' && panels.length === 2 &&
          panels.every(panel => heading.getBoundingClientRect().bottom <= panel.getBoundingClientRect().top);
      })()`;
      assert.equal(await evaluate(settingsHeadingAbovePanels), true);
      assert.equal(await evaluate("document.querySelector('.account-shell input[type=checkbox]').disabled"), true);
      let expectedDevice = device;
      if (process.env.SPT_TEST_USB_DEVICE) {
        const usbDevice = JSON.stringify(process.env.SPT_TEST_USB_DEVICE);
        await waitFor("document.querySelector('.setup-intro')!==null && document.querySelector('.personal-calibration')!==null");
        assert.equal(await evaluate("document.querySelector('.account-alerts, .live-workspace, .live-summary')===null"),true,'Newly paired devices must complete their own setup');
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.v-navigation-drawer')).display"),'none');
        await openNotifications();
        await waitFor(`document.querySelector('.notification-list')?.textContent.includes(${usbDevice})`);
        assert.equal(await evaluate("document.querySelector('.account-shell .notice') === null"), true);
        await evaluate("document.querySelector('.notification-heading button').click()");
        await waitFor("document.querySelector('.notification-badge') === null");
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
        await openAccountMenu();
        await waitFor(`document.querySelector('.account-menu-panel select')?.value === ${usbDevice}`);
        await send('Page.reload');
        await waitFor("document.querySelector('.notification-trigger') !== null");
        await openNotifications();
        await waitFor(`document.querySelector('.notification-list')?.textContent.includes(${usbDevice})`);
        assert.equal(await evaluate("document.querySelector('.notification-badge') === null"), true);
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
        // Reload selects the first account device; notification read state is server-persisted.
        expectedDevice = device;
      } else if (process.env.SPT_TEST_PAIRING_CODE) {
        await waitFor("document.querySelector('.account-alerts li') !== null");
        assert.equal(await evaluate("document.querySelector('.account-shell input[type=checkbox]').disabled"), true);
        assert.equal(await evaluate("document.querySelector('.account-panel .account-form').querySelectorAll('input').length"), 1);
        const pairingCode = JSON.stringify(process.env.SPT_TEST_PAIRING_CODE);
        const pairingDevice = JSON.stringify(process.env.SPT_TEST_PAIRING_DEVICE);
        await evaluate(`(() => {
          const form = document.querySelector('.account-panel .account-form');
          const field = form.querySelector('input');
          field.value = ${pairingCode};
          field.dispatchEvent(new Event('input', { bubbles: true }));
          form.querySelector('button[type=submit]').click();
        })()`);
        await openNotifications();
        await waitFor(`document.querySelector('.notification-list')?.textContent.includes(${pairingDevice})`);
        await evaluate("document.querySelector('.notification-heading button').click()");
        await waitFor("document.querySelector('.notification-badge') === null");
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
        expectedDevice = pairingDevice;
      }
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: true });
      assert.equal(await evaluate(settingsHeadingAbovePanels), true);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.account-menu-label')).display"), 'none');
      await openAccountMenu();
      await waitFor(`document.querySelector('.account-menu-panel select')?.value === ${expectedDevice}`);
      await waitFor(accountMenuFits);
      await screenshot('account-menu-mobile.png');
      await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
      await openNotifications();
      await waitFor(notificationFits);
      await screenshot('notifications-mobile.png');
      if (process.env.SPT_TEST_USB_CONNECTION) {
        await fs.unlink(process.env.SPT_TEST_USB_CONNECTION);
        await waitFor("document.querySelector('.notification-list')?.textContent.includes('sẵn sàng ghép với tài khoản khác')");
        await waitFor("document.querySelector('.notification-badge') !== null");
        await screenshot('notifications-mobile-unread.png');
        await evaluate("document.querySelector('.notification-item--unread').click()");
        await waitFor("document.querySelector('.notification-badge') === null");
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
        await openAccountMenu();
        const usbDevice = JSON.stringify(process.env.SPT_TEST_USB_DEVICE);
        await waitFor(`!Array.from(document.querySelector('.account-menu-panel select')?.options || []).some(option => option.value === ${usbDevice})`);
      }
      else {
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
        await openAccountMenu();
      }
      await evaluate("document.querySelector('.account-logout').click()");
      await waitFor("document.querySelector('.account-auth') !== null");
      assert.equal(await evaluate("document.querySelector('.account-menu-trigger, .account-email, .account-alerts, .notification-trigger, .notification-panel') === null"), true);
      assert.equal(await evaluate(chromeHidden), true);
      assert.deepEqual(errors, []);
      console.log('Firebase account UI: registration, verification, password setup, login, linked device, mobile layout and logout passed.');
      return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='demo-sampling') {
      await seedDemoReference();
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        void send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({status:'not_configured'})).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/insights',requestStage:'Request'}]});
      const count=()=>evaluate("Number.parseInt(document.querySelector('.monitor-samples').textContent,10)");
      const settle=()=>evaluate("new Promise(resolve=>setTimeout(resolve,1200))");
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.monitor-samples')!==null");
      assert.equal(await count(),0);await settle();assert.equal(await count(),0,'Idle Demo must not invent samples');
      await evaluate("document.querySelector('.session-action').click()");
      await waitFor("document.querySelector('.stop-session')!==null");await settle();assert.ok(await count()>=8);
      await evaluate("document.querySelector('.demo-playback button').click()");
      const paused=await count();const pausedPitch=await evaluate("document.querySelector('.live-reading strong').textContent");
      await settle();assert.equal(await count(),paused);assert.equal(await evaluate("document.querySelector('.live-reading strong').textContent"),pausedPitch);
      await evaluate("document.querySelector('.demo-controls-toggle').click()");
      await evaluate("(()=>{const slider=document.querySelector('.demo-slider input');slider.value='35';slider.dispatchEvent(new Event('input',{bubbles:true}));})()");
      assert.equal(await count(),paused+1);assert.ok(await evaluate("document.querySelector('.live-reading strong').textContent.includes('35.0')"));
      await settle();assert.equal(await count(),paused+1,'A manual edit records once instead of restarting the sample timer');
      await evaluate("document.querySelectorAll('.posture-view-tabs button')[1].click()");
      await waitFor("document.querySelector('.modal-playback')!==null");await evaluate("document.querySelector('.modal-playback').click()");
      await settle();assert.ok(await count()>paused+1);assert.equal(await evaluate("document.querySelector('.demo-playback button').getAttribute('aria-pressed')"),'true');
      assert.ok(await evaluate("(document.querySelector('#tracking-chart .timeline path').getAttribute('d').match(/M/g)||[]).length>1"),'Resuming leaves a gap instead of joining across unmeasured time');
      await evaluate("document.querySelector('.stop-session').click()");
      await waitFor("document.querySelector('.stop-session')===null");const stopped=await count();await settle();assert.equal(await count(),stopped,'Ending freezes the count as well as the MPU simulation');
      const stored=await evaluate("JSON.parse(localStorage.getItem('spt.demo.sessions.v1'))[0]");
      assert.ok(stored.final.valid_measurement_ms>500);assert.ok(stored.final.elapsed_ms-stored.final.valid_measurement_ms>=1800,'Pause time is not classified as observed posture');
      await evaluate("document.querySelector('.modal-close').click();document.querySelector('.session-action').click()");
      await waitFor("document.querySelector('.stop-session')!==null");assert.ok(await count()<stopped,'A new session starts its own sample buffer');
      await evaluate("document.querySelector('.stop-session').click()");
      assert.deepEqual(errors,[]);console.log('Demo sampling passed: idle/pause/end stay fixed, explicit manual edits add one point, popup playback resumes with gaps, paused time is excluded, and a new session resets the count.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='chart-layout') {
      const {history,record}=require('../backend/analytics-fixtures');
      const {api}=await history(Array.from({length:17},(_,i)=>record('layout_'+i,{start:Date.UTC(2026,10,10+i,8)})));
      const overviewReport=await api.report({device_id:'esp32_01',preset:'all',grouping:'session',completed_only:'1'});
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const body=message.params.request.url.includes('/report')?overviewReport:{status:'not_configured'};
        void send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/insights',requestStage:'Request'},{urlPattern:'*/spt/analytics/report*',requestStage:'Request'}]});
      const geometry=()=>evaluate("[...document.querySelectorAll('[data-trend-plot]')].map(plot=>{const svg=plot.querySelector('svg'),grid=svg.querySelector('line'),matrix=svg.getScreenCTM(),bounds=svg.getBoundingClientRect(),end=new DOMPoint(Number(grid.getAttribute('x2')),0).matrixTransform(matrix);return {plot:plot.dataset.trendPlot,width:plot.clientWidth,viewWidth:svg.viewBox.baseVal.width,scale:matrix.a,fill:(end.x-bounds.left)/bounds.width};})");
      const check=async label=>{
        await evaluate("new Promise(resolve=>setTimeout(resolve,500))");const plots=await geometry();console.log(JSON.stringify({label,plots}));
        assert.equal(plots.length,3);for(const plot of plots){assert.ok(Math.abs(plot.width-plot.viewWidth)<=1,label+': '+plot.plot+' viewBox must follow the visible plot width');assert.ok(plot.fill>.9,label+': '+plot.plot+' grid must fill the plot');}
      };
      await seedDemoReference();
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.trend-generate')!==null");await evaluate("document.querySelector('.trend-generate').click()");
      await waitFor("document.querySelector('#trend-angles .trend-line-plot svg, .trend-error')!==null");
      assert.equal(await evaluate("document.querySelector('.trend-error')?.textContent || ''"), '');
      await check('generated daily report');
      await evaluate("[...document.querySelectorAll('.trend-presets button')].find(button=>button.textContent==='Tất cả').click()");
      await waitFor("document.querySelector('#trend-angles .trend-line-plot svg')!==null && document.querySelector('.trend-refresh').disabled===false");
      await evaluate("(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='session';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('#trend-angles .trend-line-plot svg')!==null && document.querySelector('.trend-refresh').disabled===false");await check('saved sessions');
      assert.equal(await evaluate("document.querySelector('#trend-angles .trend-count').textContent"),'14 phiên');
      await evaluate("document.querySelector('#trend-angles').scrollIntoView({block:'center'})");await evaluate("new Promise(resolve=>setTimeout(resolve,900))");await screenshot('chart-layout-desktop.png');
      await evaluate("document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('#trend-angles .trend-line-plot svg')!==null && document.querySelector('.trend-refresh').disabled===false");await check('refreshed saved sessions');
      for(const width of [1100,768,390,1440]){
        await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await check('viewport '+width);
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
        if(width===390){await evaluate("document.querySelector('#trend-angles').scrollIntoView({block:'center'})");await screenshot('chart-layout-mobile.png');}
      }
      await send('Page.reload');await waitFor("document.querySelector('#trend-angles .trend-line-plot svg')!==null");await check('reload with saved assessment/filter state');
      await send('Page.navigate',{url:dashboardOrigin+'/spt/progress'});await waitFor("document.querySelector('#posture-analysis #trend-angles .trend-line-plot svg')!==null");await check('Progress with 17 saved sessions');
      assert.equal(await evaluate("document.querySelector('#trend-angles .trend-count').textContent"),'17 phiên');
      await send('Emulation.setDeviceMetricsOverride',{width:1100,height:1000,deviceScaleFactor:1,mobile:false});await check('Progress after resize');
      assert.deepEqual(errors,[]);console.log('Chart layout fills each panel on initial load, saved-session filter changes, refresh, navigation reload and desktop/mobile resize.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='ai-cache-live') {
      const input=JSON.parse(await fs.readFile(path.join(screenshotDirectory,'groq-random-request.json'),'utf8'));
      const scope='codex_navigation_cache_review_v4';let requests=0;
      await send('Network.enable');socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Network.requestWillBeSent'&&message.params.request.url.endsWith('/spt/analytics/insights'))requests++;});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.demo-f04-preview .trends-panel')!==null");
      await evaluate('localStorage.setItem("spt.demo.sessions.v1",'+JSON.stringify(JSON.stringify(input.preview.sessions))+');localStorage.setItem("spt.ai.memory.scope",'+JSON.stringify(scope)+');sessionStorage.setItem("spt.analysis.filters.v1",'+JSON.stringify(JSON.stringify({['demo:'+scope]:input.preview.filters}))+');');
      await send('Page.reload');await waitFor("document.querySelectorAll('.trend-ai-attention section').length===6");
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('nvidia-saved-assessment.png');
      const before=requests;
      await send('Page.navigate',{url:dashboardOrigin+'/spt/history'});await waitFor("location.pathname==='/spt/history'&&document.querySelector('.v-navigation-drawer')!==null");
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});await waitFor("document.querySelectorAll('.trend-ai-attention section').length===6");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1000))");assert.equal(requests,before);
      await send('Page.reload');await waitFor("document.querySelectorAll('.trend-ai-attention section').length===6");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1000))");assert.equal(requests,before);
      assert.deepEqual(errors,[]);console.log('Real NVIDIA saved assessment renders all six chart reviews and survives navigation/full reload without another insights request.');return;
    }
    if(['ai-live','ai-large-live','ai-random-live'].includes(process.env.SPT_DASHBOARD_MODE)) {
      const random=process.env.SPT_DASHBOARD_MODE==='ai-random-live';
      let input=random?null:JSON.parse(await fs.readFile(path.join(screenshotDirectory,process.env.SPT_DASHBOARD_MODE==='ai-large-live'?'groq-large-request.json':'groq-live-request.json'),'utf8'));
      if(random){
        await send('Network.enable',{maxPostDataSize:8388608});
        socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Network.requestWillBeSent'&&message.params.request.url.endsWith('/spt/analytics/insights')&&message.params.request.postData)input=JSON.parse(message.params.request.postData);});
      }
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.demo-f04-preview .trends-panel') !== null");
      if(random)await evaluate("document.querySelector('.trend-generate').click()");
      else{
        await evaluate('localStorage.setItem("spt.demo.sessions.v1",'+JSON.stringify(JSON.stringify(input.preview.sessions))+')');
        await send('Page.reload');
      }
      try{await waitFor("document.querySelector('.trend-ai-overview') !== null");}
      catch(error){await screenshot('groq-live-error.png');console.error(await evaluate("document.querySelector('#trend-insights')?.textContent"),errors);throw error;}
      assert.equal(await evaluate("document.querySelector('#trend-insights').nextElementSibling.id"),'trend-details');
      assert.equal(await evaluate("document.querySelector('#trend-insights h3').textContent"),'Đánh giá từ AI');
      assert.equal(await evaluate("document.querySelector('#trend-insights .trend-ai-label, #trend-insights .trend-ai-refresh, #trend-insights .trend-stat-notes') === null"),true);
      assert.equal(await evaluate("/giả lập|Groq|GPT|Demo/i.test(document.querySelector('#trend-insights').textContent)"),false);
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-chart-link').length===document.querySelectorAll('.trend-ai-attention section').length"),true);
      if(random)assert.equal(await evaluate("document.querySelectorAll('.trend-ai-attention section').length>=4"),true,'A complete report should discuss several distinct chart views');
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-reminders li').length>0"),true);
      if(process.env.SPT_DASHBOARD_MODE==='ai-large-live'||random)assert.ok(Buffer.byteLength(JSON.stringify(input))>32768);
      if(random){assert.equal(input.preview.sessions.length,14);await fs.writeFile(path.join(screenshotDirectory,'groq-random-request.json'),JSON.stringify(input));}
      assert.equal(await evaluate("[...document.querySelectorAll('.trend-ai-reminders li')].every(item=>!/[0-9]/.test(item.textContent))"),true);
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('groq-live-desktop.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await evaluate("new Promise(resolve=>setTimeout(resolve,400))");
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('groq-live-mobile.png');
      await evaluate("document.querySelector('#trend-events .trend-line-plot').style.width='40px'");
      await waitFor("document.querySelector('#trend-events svg').viewBox.baseVal.width < 68");
      assert.equal(await evaluate("[...document.querySelectorAll('#trend-events rect')].every(rect=>Number(rect.getAttribute('width'))>=0)"),true);
      await evaluate("document.querySelector('#trend-events .trend-line-plot').style.removeProperty('width')");
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);assert.deepEqual(errors,[]);
      console.log(random?'Real Groq feedback passed for 14 generated sessions over 32 KiB, with nonnegative chart bars at narrow widths.':'Real Groq feedback renders for a synthetic saved session: personalized reminders, explicit Demo label, panel order and mobile passed.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='overview-trends') {
      await seedDemoReference();
      const {history,record}=require('../backend/analytics-fixtures');
      const {api}=await history([record('overview_saved_1'),record('overview_saved_2',{start:Date.UTC(2026,11,2,8)})]);
      const report=await api.report({device_id:'esp32_01',preset:'all',grouping:'session',completed_only:'1'});
      let historyReads=0,insightsCalls=0;
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const {requestId,request}=message.params,isInsights=request.url.includes('/insights');
        let body;
        if(isInsights){insightsCalls++;const input=JSON.parse(request.postData);assert.equal(input.preview,undefined,'Progress must use device History');body={status:'not_configured'};}
        else{historyReads++;body=report;}
        void send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/report*',requestStage:'Request'},{urlPattern:'*/spt/analytics/insights',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('#tracking-chart')!==null");
      assert.equal(await evaluate("document.querySelector('#posture-analysis, .trends-panel')===null"),true);
      assert.equal(historyReads,0);
      const menu=await evaluate("[...document.querySelectorAll('.v-navigation-drawer a')].map(a=>a.getAttribute('href'))");
      assert.deepEqual(menu,['/spt/dashboard','/spt/history','/spt/progress','/spt/settings','/spt/demo']);
      await evaluate("document.querySelector('.v-navigation-drawer a[href=\"/spt/progress\"]').click()");
      await waitFor("document.querySelectorAll('#posture-analysis .trend-kpi').length===4");
      assert.equal(await evaluate("location.pathname==='/spt/progress' && document.querySelector('#tracking-chart')===null"),true);
      assert.equal(await evaluate("document.querySelectorAll('.progress-analysis .trends-panel').length"),1);
      assert.equal(await evaluate("document.querySelector('.trend-source').textContent.includes('LỊCH SỬ THIẾT BỊ')"),true);
      assert.equal(await evaluate("document.querySelector('.trend-generate')===null"),true);
      assert.equal(await evaluate("document.querySelector('#trend-insights').nextElementSibling.id"),'trend-details');
      await evaluate("document.querySelector('#posture-analysis').scrollIntoView()");await evaluate("new Promise(resolve=>setTimeout(resolve,650))");await screenshot('progress-saved-analysis-desktop.png');
      const beforeTicks=historyReads;await evaluate("new Promise(resolve=>setTimeout(resolve,2200))");assert.equal(historyReads,beforeTicks,'Live state ticks must not remount the historical analysis');
      assert.ok(insightsCalls<=1);
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await evaluate("document.querySelector('#posture-analysis').scrollIntoView()");await evaluate("new Promise(resolve=>setTimeout(resolve,450))");await screenshot('progress-saved-analysis-mobile.png');
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
      await send('Page.navigate',{url:dashboardOrigin+'/spt/trends'});
      await waitFor("location.pathname==='/spt/progress'&&document.querySelector('#posture-analysis .trends-panel')!==null");
      const legacyHashRedirect = new Promise((resolve,reject) => {
        const onNavigation = event => {
          const message = JSON.parse(event.data);
          if (message.method === 'Page.frameNavigated' && message.params.frame.url === dashboardOrigin+'/spt/progress') {
            clearTimeout(timer);
            socket.removeEventListener('message',onNavigation);
            resolve();
          }
        };
        const timer = setTimeout(() => {
          socket.removeEventListener('message',onNavigation);
          reject(new Error('The old Dashboard analysis link did not open Progress'));
        },10000);
        socket.addEventListener('message',onNavigation);
      });
      await send('Page.navigate',{url:dashboardOrigin+'/spt/dashboard#posture-analysis'});
      await legacyHashRedirect;
      await waitFor("location.pathname==='/spt/progress'&&document.querySelector('#posture-analysis .trends-panel')!==null");
      const legacyProgress = await fetch(dashboardOrigin + '/spt/progress/');
      assert.equal(legacyProgress.url, dashboardOrigin + '/spt/progress');
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.demo-f04-preview .trends-panel')!==null");
      assert.equal(await evaluate("document.querySelector('#posture-analysis')===null"),true);assert.deepEqual(errors,[]);
      console.log('Progress owns saved-session analysis. Overview, navigation, legacy links, source separation and mobile passed.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='trend-tooltips') {
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        void send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({status:'not_configured'})).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/insights',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.trend-generate') !== null");
      await evaluate("document.querySelector('.trend-generate').click()");
      await waitFor("document.querySelector('#trend-duration rect[data-trend-tip]') !== null");
      const hover=async(selector,fraction=.5)=>{
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
        await evaluate('new Promise(resolve=>setTimeout(resolve,900))');
        const point=await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:b.left+b.width*${fraction},y:b.top+b.height/2};})()`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
        await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]') !== null");
        return evaluate("document.querySelector('.trend-chart-tooltip[role=tooltip]').textContent");
      };
      let text=await hover('#trend-duration rect[data-trend-tip]');
      assert.match(text,/Toàn phiên/);assert.match(text,/Thời lượng từng phiên/);
      await screenshot('trend-tooltip-duration-desktop.png');
      text=await hover('#trend-distribution rect[data-trend-tip]');assert.match(text,/%/);
      text=await hover('#trend-regions [data-trend-tip]');assert.match(text,/Mức lệch trung bình/);assert.match(text,/°/);
      await evaluate("document.querySelector('#trend-composition').scrollIntoView({block:'center'})");
      await evaluate('new Promise(resolve=>setTimeout(resolve,900))');
      const ring=await evaluate("(()=>{const svg=document.querySelector('.trend-donut'),circle=svg.querySelector('circle[data-trend-tip]'),b=svg.getBoundingClientRect(),length=Number(circle.getAttribute('stroke-dasharray').split(' ')[0]),angle=-Math.PI/2+Math.min(length/144,Math.PI/4);return {x:b.left+b.width/2+72*Math.cos(angle)*b.width/200,y:b.top+b.height/2+72*Math.sin(angle)*b.height/200};})()");
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...ring});await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]')?.textContent.includes('Thời gian trong các phiên')");
      assert.match(await evaluate("document.querySelector('.trend-chart-tooltip[role=tooltip]').textContent"),/%/);
      text=await hover('#trend-exceedance [data-trend-plot]');assert.match(text,/Kỳ đang chọn/);assert.match(text,/Kỳ trước/);
      assert.match(await evaluate("document.querySelector('.trend-chart-tooltip>strong').textContent"),/\d{2}\/\d{2}\/\d{4}/);
      assert.equal(await evaluate("document.querySelectorAll('#trend-exceedance .trend-hover-guide').length"),1);
      await screenshot('trend-tooltip-rate-desktop.png');
      text=await hover('#trend-angles [data-trend-plot]');assert.match(text,/P1–P2/);
      assert.equal(await evaluate("document.querySelectorAll('.trend-chart-tooltip[role=tooltip] .trend-tooltip-row').length"),3);
      await evaluate("document.querySelector('#trend-angles .trend-series button.active').click()");
      await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]') === null");
      await hover('#trend-angles [data-trend-plot]');
      assert.equal(await evaluate("document.querySelectorAll('.trend-chart-tooltip[role=tooltip] .trend-tooltip-row').length"),2);
      text=await hover('#trend-events [data-trend-plot]');assert.match(text,/lần\/giờ/);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:80});
      await evaluate("document.querySelector('#trend-distribution rect[data-trend-tip]').focus()");
      await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]')?.textContent.includes('Thời gian ở từng mức lệch mốc')");
      assert.equal(await evaluate("document.activeElement.getAttribute('aria-describedby') === document.querySelector('.trend-chart-tooltip[role=tooltip]').id"),true);
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
      await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]') === null");
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
      await evaluate("document.activeElement.blur();new Promise(resolve=>setTimeout(resolve,500))");
      await evaluate("[...document.querySelectorAll('#trend-distribution rect[data-trend-tip]')].at(-1).scrollIntoView({block:'center'})");
      await evaluate('new Promise(resolve=>setTimeout(resolve,900))');
      const tap=await evaluate("(()=>{const b=[...document.querySelectorAll('#trend-distribution rect[data-trend-tip]')].at(-1).getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2};})()");
      assert.ok(tap.x>0&&tap.x<390&&tap.y>0&&tap.y<844,'Tap uses a visible bar after responsive layout settles');
      await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...tap,radiusX:4,radiusY:4}]});
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      try{await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]') !== null");}catch(error){await screenshot('trend-tooltip-touch-error.png');throw error;}
      await evaluate('new Promise(resolve=>setTimeout(resolve,200))');
      assert.equal(await evaluate("(()=>{const b=document.querySelector('.trend-chart-tooltip[role=tooltip]').getBoundingClientRect();return b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight;})()"),true,'Mobile tooltip stays inside the viewport');
      await screenshot('trend-tooltip-mobile.png');
      await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:5,y:120,radiusX:4,radiusY:4}]});
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]') === null");
      await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await send('Page.reload');await waitFor("document.querySelector('#trend-duration rect[data-trend-tip]') !== null");
      assert.equal(await evaluate("document.querySelectorAll('.trend-reveal-pending').length"),0);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('#trend-duration')).animationName"),'none');
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);assert.deepEqual(errors,[]);
      console.log('Chart tooltips passed: bars, donut, regions, shared line-series values, comparison, keyboard/Escape, mobile tap/clamping/dismissal and reduced-motion reveals.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='ai-insights') {
      await seedDemoReference();
      let fixtureMode='ready',aiCalls=0,lastInput,waitingResponses=0,processingResponses=0;
      socket.addEventListener('message',event=>{
        const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
        const {requestId,request}=message.params;lastInput=JSON.parse(request.postData);aiCalls++;
        const failed=fixtureMode==='error';
        const waiting=waitingResponses>0;if(waiting)waitingResponses--;
        const body=waiting?{status:'waiting',retryAfter:1}:failed?{error:{code:'AI_INVALID_RESPONSE',message:'Đánh giá chưa hoàn tất. Bạn thử lại sau nhé.'}}:{status:'ready',provider:fixtureMode==='nvidia'?'NVIDIA':'Groq',...(fixtureMode==='nvidia'?{model:'mistralai/mistral-large-4-1t-a52b',fallback:true}:{}),source:'simulated',generatedAt:Date.now(),feedback:{
          overview:fixtureMode==='escape'?'<img src=x onerror="globalThis.aiInjected=true">':'Trong các phiên đang chọn, có những đợt bạn ngồi lệch khỏi tư thế chuẩn đã lưu trong một khoảng khá lâu. Khi thấy mỏi, bạn có thể đổi tư thế cho thoải mái hơn.',
          attention:[{title:'Những đợt ngồi lệch tư thế kéo dài',text:'Có những đợt bạn ngồi lệch khỏi tư thế chuẩn trong một khoảng khá lâu. Khi thấy mỏi, bạn có thể đổi tư thế hoặc đứng dậy vận động nhẹ.',chart:{id:'events',label:'Những đợt ngồi lệch tư thế kéo dài'},evidence:[{id:'sessions',label:'Số phiên đã lưu',value:7,unit:'phiên'}]},{title:'Quan sát vùng lưng trên',text:'Lưng trên lệch khỏi tư thế chuẩn đã lưu nhiều hơn các vùng còn lại. Bạn có thể xem lại màn hình và tài liệu có đặt ở vị trí dễ nhìn không.',chart:{id:'regions',label:'So sánh các vùng lưng'},evidence:[]}],
          reminders:['Khi nhận ra mình đang ngồi khom quá mức, hãy thả lỏng vai và điều chỉnh lại tư thế cho thoải mái.','Đổi tư thế hoặc đứng dậy vận động nhẹ khi cảm thấy mỏi.']}};
        if(body.feedback){
          body.feedback.attention[0].evidence=[{id:'eventRate',label:'Số lần kéo dài, tính trung bình mỗi giờ theo dõi',value:5.4,unit:'lần/giờ'},{id:'eventCount',label:'Số đợt ngồi lệch tư thế kéo dài',value:38,unit:'lần'},{id:'longestBoutMs',label:'Đợt ngồi lệch tư thế lâu nhất',value:768000,unit:'ms'}];
          body.feedback.attention[1].evidence=['Lưng trên','Giữa lưng phía trên','Giữa lưng phía dưới','Lưng dưới'].map((region,index)=>({id:'referenceDeviation'+index,label:region+' · mức lệch trung bình so với tư thế chuẩn đã lưu',value:[13.4,8.8,4.2,1.3][index],unit:'°'}));
        }
        if(processingResponses>0){processingResponses--;delete body.feedback;body.status='processing';body.jobId='fixture-analysis-job';body.pollAfter=1;}
        if(fixtureMode==='previous'){body.status='failed';body.error={code:'AI_TIMEOUT',message:'Chưa nhận được đánh giá mới.'};body.previous={feedback:body.feedback,generatedAt:Date.now()-86400000,range:{from:Date.UTC(2026,10,5),to:Date.UTC(2026,10,11)}};delete body.feedback;}
        void send('Fetch.fulfillRequest',{requestId,responseCode:failed&&!waiting?502:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')}).catch(()=>{});
      });
      await send('Fetch.enable',{patterns:[{urlPattern:'*/spt/analytics/insights',requestStage:'Request'}]});
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.demo-f04-preview .trend-empty') !== null");
      await evaluate("document.querySelector('.trend-generate').click()");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      assert.equal(await evaluate("document.querySelector('#trend-insights').nextElementSibling.id"),'trend-details');
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-attention section').length"),2);
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-reminders li').length"),2);
      assert.equal(await evaluate("document.querySelector('#trend-insights').textContent.includes('Dữ liệu còn thiếu')"),false);
      assert.equal(await evaluate("document.querySelector('#trend-insights h3').textContent"),'Đánh giá từ AI');
      assert.equal(await evaluate("document.querySelector('.trend-ai-refresh, .trend-ai-label, .trend-stat-notes') === null"),true);
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-chart-link').length"),2);
      assert.equal(lastInput.preview.filters.grouping,'day');assert.equal(lastInput.preview.sessions.length,14);
      const beforeNavigation=aiCalls;
      const leaveAndReturn=async()=>{
        await send('Page.navigate',{url:dashboardOrigin+'/spt/history'});
        await waitFor("location.pathname==='/spt/history' && document.querySelector('.v-navigation-drawer')!==null");
        await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
        await waitFor("document.querySelector('.demo-f04-preview .trend-kpi')!==null");
      };
      await leaveAndReturn();
      await waitFor("document.querySelector('.trend-ai-overview')!==null");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1100))");
      assert.equal(aiCalls,beforeNavigation,'Returning to the same saved report must not request another completion');
      assert.equal(await evaluate("document.querySelector('.trend-filter-fields select').value"),'day','Returning preserves the report grouping');
      assert.equal(await evaluate("JSON.parse(sessionStorage.getItem('spt.analysis.filters.v1'))[Object.keys(JSON.parse(sessionStorage.getItem('spt.analysis.filters.v1')))[0]].preset"),'lastweek');
      await send('Page.reload');
      await waitFor("document.querySelector('.trend-ai-overview')!==null");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1100))");
      assert.equal(aiCalls,beforeNavigation,'A full page reload restores the saved assessment without calling AI');
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('groq-feedback-desktop.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await evaluate("new Promise(resolve=>setTimeout(resolve,400))");
      await evaluate("document.querySelector('#trend-insights').scrollIntoView()");await screenshot('groq-feedback-mobile.png');
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
      fixtureMode='error';await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('#trend-insights [role=alert]') !== null");
      assert.equal(await evaluate("document.querySelectorAll('.trend-kpi').length"),4);
      assert.equal(await evaluate("document.querySelector('.trend-ai-status button').disabled"),true);
      await waitFor("document.querySelector('.trend-ai-status button')?.disabled === false");
      fixtureMode='escape';await evaluate("document.querySelector('.trend-ai-status button').click()");
      await waitFor("document.querySelector('.trend-ai-overview')?.textContent.includes('<img')");
      assert.equal(await evaluate("document.querySelector('.trend-ai-overview img') === null && globalThis.aiInjected === undefined"),true);
      fixtureMode='ready';await evaluate("sessionStorage.removeItem('spt.ai.views.v1');(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='session';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.trend-ai-overview')?.textContent.startsWith('Trong các phiên')");
      assert.equal(lastInput.preview.filters.grouping,'session');assert.ok(aiCalls>=4);
      const beforeWait=aiCalls;waitingResponses=1;await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-status')?.textContent.includes('tự thử lại một lần')");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      assert.equal(aiCalls,beforeWait+2,'A temporary rate limit schedules one retry');
      const beforeLimited=aiCalls;waitingResponses=10;await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-status button')?.disabled===false");
      assert.equal(aiCalls,beforeLimited+2,'A continued rate limit must stop after one automatic retry');
      waitingResponses=0;fixtureMode='ready';await evaluate("document.querySelector('.trend-ai-status button').click()");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      waitingResponses=10;await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-status')?.textContent.includes('tự thử lại một lần')");
      const beforeFilter=aiCalls;waitingResponses=0;
      await evaluate("sessionStorage.removeItem('spt.ai.views.v1');(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='day';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1500))");
      assert.equal(lastInput.preview.filters.grouping,'day');
      assert.equal(aiCalls,beforeFilter+1,'Changing the report cancels its old retry timer');
      fixtureMode='nvidia';await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      assert.equal(await evaluate("document.querySelector('#trend-insights h3').textContent"),'Đánh giá từ AI');
      assert.equal(await evaluate("/NVIDIA|Mistral|Groq/i.test(document.querySelector('#trend-insights').textContent)"),false);
      assert.equal(await evaluate("document.querySelectorAll('.trend-ai-chart-link').length"),2);
      const beforeJob=aiCalls;processingResponses=2;await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-status')?.textContent.includes('AI đang phân tích')");
      await leaveAndReturn();
      await waitFor("document.querySelector('.trend-ai-overview') !== null");
      assert.equal(aiCalls,beforeJob+3);assert.equal(lastInput.jobId,'fixture-analysis-job');
      assert.equal(lastInput.preview.sessions,undefined,'Polling never resends the session history');
      assert.ok(lastInput.preview.memory_scope.length>=12);
      processingResponses=2;await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('.trend-ai-status')?.textContent.includes('AI đang phân tích')");
      const beforeCancel=aiCalls;processingResponses=0;
      await evaluate("sessionStorage.removeItem('spt.ai.views.v1');(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='session';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.trend-ai-overview') !== null");await evaluate("new Promise(resolve=>setTimeout(resolve,1500))");
      assert.equal(aiCalls,beforeCancel+1,'Changing filters cancels polling for the older report');
      fixtureMode='previous';await evaluate("sessionStorage.removeItem('spt.ai.views.v1');document.querySelector('.trend-refresh').click()");
      await waitFor("document.querySelector('#trend-insights [role=alert]') !== null && document.querySelector('.trend-ai-overview') !== null");
      assert.equal(await evaluate("document.querySelector('#trend-insights').textContent.includes('Đánh giá đã lưu')"),true);
      const beforeFailedNavigation=aiCalls;
      await leaveAndReturn();
      await waitFor("document.querySelector('#trend-insights [role=alert]')!==null && document.querySelector('.trend-ai-overview')!==null");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1100))");
      assert.equal(aiCalls,beforeFailedNavigation,'A failed assessment must not restart when changing pages');
      await waitFor("document.querySelector('.trend-ai-status button')?.disabled===false");
      fixtureMode='ready';await evaluate("document.querySelector('.trend-ai-status button').click()");
      await waitFor("document.querySelector('.trend-ai-overview')!==null && document.querySelector('#trend-insights [role=alert]')===null");
      assert.equal(aiCalls,beforeFailedNavigation+1);assert.equal(lastInput.retry,true,'Only an explicit retry starts a failed job again');
      assert.deepEqual(errors,[]);
      console.log('AI feedback UI passed: saved result and filter restoration on navigation/reload, pending-job resume, failure retention and explicit retry, polling/cancellation, retained earlier assessment, mobile, escaped text and bounded retries.');return;
    }
    if(process.env.SPT_DASHBOARD_MODE==='demo-trends') {
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.calibration-next')!==null");
      for(let step=0;step<3;step++)await evaluate("document.querySelector('.calibration-next').click()");
      await waitFor("document.querySelector('.calibration-confirm input')!==null");
      await evaluate("document.querySelector('.calibration-confirm input').click()");
      await waitFor("document.querySelector('.seated-capture:not(:disabled)')!==null");
      await evaluate("document.querySelector('.seated-capture').click()");
      await waitFor("document.querySelector('.calibration-finish')!==null");
      await evaluate("document.querySelector('.calibration-finish').click()");
      await waitFor("document.querySelector('.demo-f04-preview .trend-empty') !== null");
      assert.equal(await evaluate("document.querySelector('.trend-limitations') === null"),true);
      assert.equal(await evaluate("document.querySelector('.demo-f04-preview').getBoundingClientRect().top > document.querySelector('#tracking-chart').getBoundingClientRect().bottom"),true);
      await evaluate("document.querySelector('.session-action').click()");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1200))");
      assert.equal(await evaluate("document.querySelectorAll('.demo-f04-preview .trend-kpi').length"),0,'An active session must not enter historical trends');
      await evaluate("document.querySelector('.stop-session').click()");
      await waitFor("document.querySelectorAll('.demo-f04-preview .trend-kpi').length === 4");
      assert.equal(await evaluate("document.querySelectorAll('.demo-f04-preview .trend-chart-expand').length"),8);
      assert.equal(await evaluate("document.querySelector('#trend-details .trend-chart-expand, #trend-insights .trend-chart-expand')===null"),true);
      await evaluate("document.querySelector('#trend-composition .trend-chart-expand').click()");
      await waitFor("document.querySelector('#trend-composition.trend-chart-expanded[role=dialog]')!==null");
      const expandedBounds=await evaluate("(()=>{const r=document.querySelector('#trend-composition').getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,viewportWidth:document.documentElement.clientWidth,viewportHeight:innerHeight,parent:document.querySelector('#trend-composition').parentElement.tagName}})()");
      assert.equal(expandedBounds.left<=32&&expandedBounds.top<=32&&expandedBounds.right>=expandedBounds.viewportWidth-32&&expandedBounds.bottom>=expandedBounds.viewportHeight-32,true,'Expanded chart must cover the viewport: '+JSON.stringify(expandedBounds));
      assert.equal(await evaluate("document.body.style.overflow"),'hidden');
      const compositionRing=await evaluate("(()=>{const svg=document.querySelector('#trend-composition .trend-donut'),circle=svg.querySelector('circle[data-trend-tip]'),b=svg.getBoundingClientRect(),length=Number(circle.getAttribute('stroke-dasharray').split(' ')[0]),angle=-Math.PI/2+Math.min(length/144,Math.PI/4);return {x:b.left+b.width/2+72*Math.cos(angle)*b.width/200,y:b.top+b.height/2+72*Math.sin(angle)*b.height/200}})()");
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...compositionRing});
      await waitFor("document.querySelector('.trend-chart-tooltip[role=tooltip]')!==null");
      assert.equal(await evaluate("document.querySelector('.trend-chart-tooltip>strong').textContent"),'Thời gian trong các phiên');
      await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      await waitFor("document.querySelector('#trend-composition.trend-chart-expanded')===null");
      await waitFor("document.querySelector('.trend-chart-tooltip')===null");
      assert.notEqual(await evaluate("document.body.style.overflow"),'hidden');
      assert.equal(await evaluate("document.activeElement===document.querySelector('#trend-composition .trend-chart-expand')"),true);
      for(const id of ['duration','distribution','regions','exceedance','events','angles','vibration']) {
        await evaluate(`document.querySelector('#trend-${id} .trend-chart-expand').click()`);
        await waitFor(`document.querySelector('#trend-${id}.trend-chart-expanded[role=dialog]')!==null`);
        assert.equal(await evaluate("document.body.style.overflow"),'hidden');
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        await waitFor(`document.querySelector('#trend-${id}.trend-chart-expanded')===null`);
      }
      assert.equal(await evaluate("document.querySelector('#trend-insights').nextElementSibling.id"),'trend-details');
      assert.equal(await evaluate("document.querySelectorAll('#trend-angles circle').length"),4,'One average point per saved session and selected angle');
      assert.equal(await evaluate("document.querySelectorAll('#trend-distribution svg rect').length"),6);
      assert.equal(await evaluate("document.querySelectorAll('.trend-region-bars > div').length"),4);
      assert.equal(await evaluate("document.querySelectorAll('.trend-donut circle').length > 1"),true);
      const before=await evaluate("document.querySelector('#trend-angles .trend-data-line').getAttribute('d')");
      await evaluate("document.querySelector('.session-action').click();new Promise(resolve=>setTimeout(resolve,1200))");
      assert.equal(await evaluate("document.querySelector('#trend-angles .trend-data-line').getAttribute('d')"),before,'A running second session must leave the history chart unchanged');
      await evaluate("document.querySelector('.stop-session').click()");
      await waitFor("document.querySelectorAll('#trend-angles circle').length === 8");
      await waitFor("document.querySelector('#trend-exceedance .trend-session-values')!==null");
      assert.equal(await evaluate("document.querySelectorAll('#trend-exceedance .trend-session-values strong').length"),2);
      assert.equal(await evaluate("[...document.querySelectorAll('.v-navigation-drawer a')].some(a=>a.href.endsWith('/progress'))"),false);
      await waitFor("document.querySelector('#trend-angles .trend-data-line').getAttribute('d').split('L').length===2");
      assert.equal(await evaluate("JSON.parse(localStorage.getItem('spt.demo.sessions.v1')).length"),2);
      assert.equal(await evaluate("document.querySelector('.demo-f04-preview .trend-source').textContent.includes('GIẢ LẬP')"),true);
      await evaluate("(()=>{const select=document.querySelector('.trend-posture-select select');select.value='0';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('#trend-angles svg[aria-label=\"Diễn biến dáng ngồi trong phiên\"]')!==null");
      assert.equal(await evaluate("document.querySelectorAll('#trend-angles .trend-data-line').length"),4);
      assert.equal(await evaluate("[...document.querySelectorAll('#trend-angles .trend-data-line')].every(path=>!/(NaN|Infinity)/.test(path.getAttribute('d')))"),true);
      await evaluate("(()=>{const select=document.querySelector('.trend-posture-select select');select.value='';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await send('Page.reload');
      await waitFor("document.querySelectorAll('#trend-angles circle').length === 8");
      await evaluate("document.querySelector('#trend-angles').scrollIntoView()");
      await screenshot('demo-trends-sessions.png');
      await evaluate("document.querySelector('.demo-controls-toggle').click()");
      await waitFor("document.querySelector('.demo-controls-toggle').getAttribute('aria-expanded')==='true'");
      await screenshot('demo-random-controls.png');
      await evaluate("document.querySelector('.demo-history-generate').click()");
      await waitFor("document.querySelector('.trend-generate:not(:disabled)') !== null");
      await waitFor("document.querySelectorAll('#trend-exceedance circle').length === 14");
      await waitFor("document.querySelector('#trend-vibration .trend-event-select select option[value]:not([value=\"\"])')!==null");
      assert.equal(await evaluate("document.querySelectorAll('#trend-vibration .trend-vibration-summary b').length"),4);
      await evaluate("(()=>{const select=document.querySelector('#trend-vibration .trend-event-select select');select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('#trend-vibration .trend-svg-wrap svg path')!==null");
      assert.equal(await evaluate("document.querySelector('#trend-vibration').textContent.includes('Nhắc rung giả lập')"),true);
      assert.equal(await evaluate("document.querySelector('.demo-controls-toggle').getAttribute('aria-expanded')"),'false');
      assert.equal(await evaluate("document.querySelector('.demo-f04-preview .trend-filter-fields select').value"),'day');
      assert.equal(await evaluate("document.querySelectorAll('#trend-exceedance .trend-data-line').length"),2);
      await waitFor("document.querySelectorAll('#trend-events svg rect').length === 7");
      assert.equal(await evaluate("[...document.querySelectorAll('#trend-events svg rect')].every(bar=>Number(bar.getAttribute('height'))>0)"),true);
      assert.equal(await evaluate("(()=>{const boxes=[...document.querySelectorAll('.trend-overview-grid>.trend-chart-card')].map(card=>card.getBoundingClientRect());return boxes.length===4&&Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width))<2&&Math.max(...boxes.map(b=>b.height))-Math.min(...boxes.map(b=>b.height))<2;})()"),true,'The four overview panels must have equal width and height');
      assert.equal(await evaluate("Math.abs(document.querySelector('#trend-angles .trend-line-plot svg').getBoundingClientRect().height-document.querySelector('#trend-exceedance .trend-line-plot svg').getBoundingClientRect().height)<2"),true);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('#trend-angles .trend-data-line')).strokeWidth === getComputedStyle(document.querySelector('#trend-exceedance .trend-data-line')).strokeWidth"),true);
      const firstRandomHistory=await evaluate("localStorage.getItem('spt.demo.sessions.v1')");
      await evaluate("document.querySelector('.trend-generate').click()");
      await waitFor("document.querySelector('.trend-generate:not(:disabled)') !== null");
      await waitFor("document.querySelectorAll('#trend-exceedance circle').length === 14");
      assert.equal(await evaluate("JSON.parse(localStorage.getItem('spt.demo.sessions.v1')).length"),16,'Regenerating sample history must not duplicate sessions');
      assert.notEqual(await evaluate("localStorage.getItem('spt.demo.sessions.v1')"),firstRandomHistory,'Each click should generate different session data');
      await evaluate("document.querySelector('#trend-exceedance').scrollIntoView()");
      await screenshot('demo-trends-weeks.png');
      await evaluate("document.querySelector('#trend-angles').scrollIntoView()");
      await screenshot('demo-angle-style.png');
      await evaluate("document.querySelector('#trend-composition').scrollIntoView()");
      await screenshot('demo-habits-overview.png');
      await evaluate("document.querySelectorAll('.trend-view-switch button')[1].click()");
      await waitFor("document.querySelectorAll('#trend-duration svg rect').length === 7");
      assert.equal(await evaluate("[...document.querySelectorAll('.trends-panel svg path')].some(path=>/NaN|Infinity/.test(path.getAttribute('d')||''))"),false);
      await screenshot('demo-habits-bouts.png');
      await evaluate("document.querySelector('#trend-distribution').scrollIntoView()");
      await screenshot('demo-habits-distribution.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await evaluate("new Promise(resolve=>setTimeout(resolve,400))");
      await evaluate("document.querySelector('#trend-composition').scrollIntoView()");
      await screenshot('demo-trends-history-mobile.png');
      await evaluate("document.querySelector('#trend-angles').scrollIntoView()");
      await screenshot('demo-angle-mobile.png');
      await evaluate("document.querySelector('#trend-events .trend-line-plot').style.width='40px';new Promise(resolve=>setTimeout(resolve,250))");
      assert.equal(await evaluate("[...document.querySelectorAll('#trend-events rect')].every(rect=>Number(rect.getAttribute('width'))>=0)"),true,'Temporary narrow layouts must never produce negative SVG widths');
      await evaluate("document.querySelector('#trend-events .trend-line-plot').style.removeProperty('width')");
      assert.equal(await evaluate("(()=>{const svg=document.querySelector('#trend-angles .trend-line-plot svg');return Math.abs(svg.viewBox.baseVal.width-svg.getBoundingClientRect().width)<2&&svg.getBoundingClientRect().height===220})()"),true,'Angle chart should resize without scaling its labels or lines');
      if(await evaluate("document.documentElement.scrollWidth>innerWidth"))console.log(await evaluate("[...document.querySelectorAll('.spt *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&!el.closest('.trend-table-scroll')).slice(0,12).map(el=>({tag:el.tagName,class:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right}))"));
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
      assert.deepEqual(errors,[]);
      console.log('Historical Demo trends: finished sessions only, stable during playback, local persistence, per-session averages, two-week comparison and mobile layout passed.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'trends-live') {
      await send('Page.navigate', { url: dashboardOrigin + '/spt/trends' });
      await waitFor("document.querySelectorAll('.trend-kpi').length === 4");
      assert.equal(await evaluate("document.querySelector('.trend-error') === null"), true);
      assert.equal(await evaluate("document.querySelector('#trend-composition .trend-donut') !== null"),true);
      assert.equal(await evaluate("document.querySelector('#trend-duration') !== null"),true);
      assert.equal(await evaluate("document.querySelector('#trend-distribution') !== null"),true);
      assert.equal(await evaluate("document.body.textContent.includes('Unknown API route')"), false);
      assert.equal(await evaluate("document.querySelector('.trend-source').textContent.includes('LỊCH SỬ THIẾT BỊ')"), true);
      assert.equal(await evaluate("document.querySelector('.trends-panel .trend-section-head') === null"), true);
      assert.equal(await evaluate("document.querySelector('.trends-panel').textContent.includes('F04 · PHÂN TÍCH DỮ LIỆU')"), false);
      await screenshot('f04-trends-live-fixed.png');
      await evaluate("(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='simulated';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.trend-loading') === null && document.querySelectorAll('.trend-kpi').length === 4");
      await send('Page.navigate', {url:dashboardOrigin+'/spt/progress'});
      await waitFor("document.querySelectorAll('#posture-analysis .trend-kpi').length === 4");
      assert.deepEqual(errors, []);
      console.log('Live web: Trends and Progress load local History through the old backend without API route errors.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'trends') {
      await send('Page.navigate',{url:dashboardOrigin+'/spt/trends'});
      try { await waitFor("document.querySelector('.trends-panel .trend-empty') !== null"); }
      catch(error){await screenshot('f04-ui-error.png');console.error(await evaluate('document.body.innerText'),errors);throw error;}
      const menu=await evaluate("[...document.querySelectorAll('.v-navigation-drawer a')].map(a=>a.getAttribute('href'))");
      assert.deepEqual(menu,['/spt/dashboard','/spt/history','/spt/progress','/spt/settings','/spt/demo']);
      await evaluate("(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='simulated';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelectorAll('.trend-kpi').length===4");
      assert.equal(await evaluate("document.querySelectorAll('.angle-stats tbody tr').length"),3);
      assert.equal(await evaluate("document.querySelector('.trend-source').textContent.includes('GIẢ LẬP')"),true);
      assert.equal(await evaluate("document.querySelectorAll('#trend-exceedance circle desc').length>0"),true);
      await screenshot('f04-trends-desktop.png');
      await evaluate("(()=>{const select=document.querySelectorAll('.trend-filter-fields select')[1];select.value='week';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.trend-loading') === null");
      assert.equal(await evaluate("document.querySelectorAll('.trend-table:not(.angle-stats) tbody tr').length>0"),true);
      await evaluate("document.querySelector('.trend-series button').click()");
      assert.equal(await evaluate("document.querySelectorAll('.angle-stats tbody tr').length"),4);
      await evaluate("(()=>{const select=document.querySelector('.trend-event-select select');select.value=[...select.options].find(o=>o.value.endsWith('|auto')).value;select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('#trend-vibration svg path') !== null");
      assert.equal(await evaluate("document.querySelector('#trend-vibration').textContent.includes('Đã xác nhận rung')"),true);
      await screenshot('f04-vibration.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await send('Page.reload');
      await waitFor("document.querySelector('.trend-empty') !== null");
      if(process.env.F04_FIXTURE_ORIGIN) {
        await fetch(process.env.F04_FIXTURE_ORIGIN+'/fixture/fail');
        await evaluate("document.querySelector('.trend-refresh').click()");
        await waitFor("document.querySelector('.trend-error') !== null");
        assert.equal(await evaluate("document.querySelector('.trend-error').textContent.includes('Fixture storage unavailable')"),true);
        await fetch(process.env.F04_FIXTURE_ORIGIN+'/fixture/recover');
        await evaluate("document.querySelector('.trend-error button').click()");
        await waitFor("document.querySelector('.trend-empty') !== null");
      }
      await evaluate("(()=>{const select=document.querySelector('.trend-filter-fields select');select.value='simulated';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelectorAll('.trend-kpi').length===4");
      await screenshot('f04-trends-mobile.png');
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
      await send('Page.reload');
      await waitFor("document.querySelector('.trend-empty') !== null");
      await send('Page.navigate',{url:dashboardOrigin+'/spt/progress'});
      await waitFor("document.querySelector('#posture-analysis .trends-panel') !== null");
      await send('Page.navigate',{url:dashboardOrigin+'/spt/demo'});
      await waitFor("document.querySelector('.demo-f04-preview .trends-panel') !== null");
      await evaluate("document.querySelector('.session-action').click()");
      await evaluate("new Promise(resolve=>setTimeout(resolve,700))");
      await evaluate("document.querySelector('.stop-session').click()");
      await waitFor("document.querySelector('.demo-f04-preview .trend-source')?.textContent.includes('GIẢ LẬP')");
      assert.equal(await evaluate("document.querySelectorAll('.demo-f04-preview .trend-kpi').length"),4);
      assert.deepEqual(errors,[]);
      console.log('F04 UI: sidebar order, local source separation, filters, weighted metrics, tooltips, event details, Progress, Demo and mobile passed.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'auto-reload') {
      const fixture=path.resolve(process.env.SPT_RELOAD_FIXTURE||'');
      assert.ok(fixture.startsWith(path.join(repositoryRoot,'.runtime','watch-test-')));
      await send('Page.navigate', {url:dashboardOrigin+'/spt/demo'});
      await waitFor("!!globalThis.sptLiveReload?.revision");
      const previousOrigin=await evaluate('performance.timeOrigin');
      await fs.appendFile(path.join(fixture,'frontend/dashboard/posture-3d.js'),'\n// isolated browser reload probe\n');
      const deadline=Date.now()+15000;
      let reloaded=false;
      while(Date.now()<deadline) {
        try { reloaded=await evaluate(`performance.timeOrigin !== ${previousOrigin} && !!globalThis.sptLiveReload?.revision`); }
        catch(error) { if(!/navigated|closed|context/i.test(error.message)) throw error; }
        if(reloaded) break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.equal(reloaded,true,'Page should reload automatically after a source edit');
      assert.equal(await evaluate('location.pathname'),'/spt/demo');
      assert.deepEqual(errors,[]);
      console.log('Browser automatically reloaded after saving 3D source.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'overview-popup') {
      await send('Page.navigate', {url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('.livepath') !== null");
      await waitFor("document.querySelector('#tracking-chart .timeline path')?.getAttribute('d')?.includes('L')");
      assert.equal(await evaluate("document.querySelectorAll('.monitor-reading').length"),4);
      await evaluate("document.querySelector('#tracking-chart').scrollIntoView()");
      await screenshot('overview-tracking.png');
      await evaluate("document.querySelectorAll('.posture-view-tabs button')[1].click()");
      await waitFor("document.querySelector('.posture-modal-stage canvas') !== null");
      assert.equal(await evaluate("document.querySelectorAll('.sensor-mini-chart').length"),4);
      await screenshot('overview-3d-popup.png');
      await evaluate("document.querySelector('.modal-close').click()");
      await waitFor("document.querySelector('.posture-modal') === null");
      assert.notEqual(await evaluate("document.body.style.overflow"),'hidden');
      assert.deepEqual(errors,[]);
      console.log('Overview with valid telemetry: integrated chart and sensors, 3D popup and 2D thumbnail passed.');
      return;
    }
    await send('Page.navigate', { url: dashboardOrigin + '/spt/demo' });
    await waitFor("document.querySelector('.calibration-next') !== null");
    await evaluate("document.querySelector('.calibration-next').click()");
    await waitFor("document.querySelector('.calibration-step-panel[data-step=\"1\"]') !== null");
    await evaluate("document.querySelector('.calibration-next').click()");
    await waitFor("document.querySelector('.calibration-step-panel[data-step=\"2\"]') !== null");
    await evaluate("document.querySelector('.calibration-next').click()");
    await waitFor("document.querySelector('.calibration-modal') !== null");
    await waitFor("document.querySelector('.calibration-confirm input') !== null");
    await evaluate("document.querySelector('.calibration-confirm input').click()");
    await evaluate("document.querySelector('.calibration-actions .seated-capture').click()");
    await waitFor("document.querySelector('.calibration-save-success') !== null");
    await evaluate("document.querySelector('.calibration-finish').click()");
    await waitFor("document.querySelector('.demo-3d-controls input[type=range]') !== null");
    await waitFor("document.querySelector('.livepath') !== null");
    assert.equal(await evaluate("document.querySelectorAll('.live-reading').length"), 4);
    await evaluate("document.querySelector('.session-action').click()");
    await waitFor("document.querySelector('.stop-session') !== null");
    await waitFor("document.querySelector('.demo-playback button').getAttribute('aria-pressed') === 'true'");
    const initialDemoPitch = await evaluate("[...document.querySelectorAll('.live-reading strong')].map(el=>el.textContent)");
    await evaluate("new Promise(resolve=>setTimeout(resolve,700))");
    const runningDemoPitch = await evaluate("[...document.querySelectorAll('.live-reading strong')].map(el=>el.textContent)");
    assert.ok(runningDemoPitch.every((value,index)=>value !== initialDemoPitch[index]),'Start should run all four simulated MPU angles');
    await evaluate("document.querySelectorAll('.posture-view-tabs button')[1].click()");
    await waitFor("document.querySelector('.modal-playback')?.getAttribute('aria-pressed') === 'true'");
    await evaluate("document.querySelector('.stop-session').click()");
    await waitFor("document.querySelector('.stop-session') === null");
    await waitFor("document.querySelector('.modal-playback').getAttribute('aria-pressed') === 'false' && document.querySelector('.demo-playback button').getAttribute('aria-pressed') === 'false'");
    const stoppedDemoPitch = await evaluate("[...document.querySelectorAll('.live-reading strong')].map(el=>el.textContent)");
    await evaluate("new Promise(resolve=>setTimeout(resolve,500))");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.live-reading strong')].map(el=>el.textContent)"),stoppedDemoPitch,'End should stop the MPU simulation, including the 3D playback');
    await evaluate("document.querySelector('.modal-close').click()");
    await waitFor("document.querySelector('.posture-modal') === null");
    await evaluate("document.querySelectorAll('.posture-view-tabs button')[1].click()");
    await waitFor("document.querySelector('.posture-3d-canvas canvas') !== null || document.querySelector('.posture-3d-error') !== null");
    assert.equal(await evaluate("document.querySelector('.posture-3d-error')?.textContent || ''"), '');
    await evaluate("(()=>{const input=document.querySelector('.demo-slider input');input.value='35';input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await waitFor("document.querySelector('.demo-slider strong')?.textContent.includes('35°')");
    await waitFor("document.querySelector('.live-reading strong')?.textContent.includes('35.0')");
    await waitFor("document.querySelector('.live-insight').textContent.includes('35.0')");
    await evaluate("document.querySelector('.demo-3d-controls .actions button').click()");
    await evaluate("(()=>{const select=document.querySelector('.demo-device-controls select');select.value='missing';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await waitFor("document.querySelector('.curve-empty') !== null");
    assert.equal(await evaluate("document.querySelector('.sensor-count').textContent"), '3 / 4');
    await evaluate("(()=>{const select=document.querySelector('.demo-device-controls select');select.value='ok';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await waitFor("document.querySelector('.posture-3d-canvas canvas') !== null");
    await evaluate("(()=>{const input=document.querySelectorAll('.demo-slider input')[4];input.value='150';input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await waitFor("document.querySelector('.view-bottom').textContent.includes('150 / 100 / 100')");
    await evaluate("document.querySelector('.demo-device-controls input[type=checkbox]').click()");
    await waitFor("document.querySelector('.sensor-count').textContent.includes('Mất kết nối')");
    assert.equal(await evaluate("document.querySelector('.session-action').disabled"), true);
    await evaluate("document.querySelector('.demo-device-controls input[type=checkbox]').click()");
    await waitFor("document.querySelector('.posture-3d-canvas canvas') !== null");
    await evaluate("document.querySelector('.demo-3d-controls .actions button').click()");
    await waitFor("document.querySelector('.demo-slider strong')?.textContent.includes('0°')");
    assert.equal(await evaluate("[...document.querySelectorAll('a')].some(a => a.getAttribute('href') === '/spt/demo' && a.textContent.includes('Demo'))"), true);
    if (process.env.SPT_DASHBOARD_MODE === 'demo-tab') {
      assert.equal(await evaluate("document.querySelector('#tracking-chart .timeline') !== null && document.querySelector('.monitor-sensors') !== null"), true);
      assert.equal(await evaluate("[...document.querySelectorAll('a')].some(a=>a.getAttribute('href') === '/spt/tracking')"), false);
      assert.equal(await evaluate("document.querySelectorAll('.sensor-mini-chart').length"), 4);
      assert.equal(await evaluate("document.querySelector('.posture-thumbnail svg').getAttribute('viewBox').split(' ').length"), 4);
      assert.equal(await evaluate("document.body.style.overflow"), 'hidden');
      assert.equal(await evaluate("document.querySelectorAll('.posture-modal-header .actions button').length"),2);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.posture-modal')).backgroundColor"),'rgb(255, 255, 255)');
      await evaluate("document.querySelector('.modal-playback').click()");
      await waitFor("document.querySelector('.modal-playback').getAttribute('aria-pressed') === 'true'");
      await evaluate("new Promise(resolve=>setTimeout(resolve,1200))");
      const changingPitch = await evaluate("document.querySelector('.live-reading strong').textContent");
      await evaluate("new Promise(resolve=>setTimeout(resolve,500))");
      assert.notEqual(await evaluate("document.querySelector('.live-reading strong').textContent"),changingPitch);
      assert.equal(await evaluate("[...document.querySelectorAll('.sensor-mini-chart path')].every(path => path.getAttribute('d').includes('L'))"),true);
      assert.deepEqual(errors, []);
      await screenshot('demo-dashboard.png');
      await evaluate("document.querySelector('.demo-controls-toggle').click()");
      assert.equal(await evaluate("(()=>{const input=document.querySelector('.demo-slider input'),r=input.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===input})()"),true);
      await screenshot('demo-controls.png');
      await evaluate("(()=>{const input=document.querySelector('.demo-slider input');input.value='45';input.dispatchEvent(new Event('input',{bubbles:true}));})()");
      await waitFor("document.querySelector('.modal-playback').getAttribute('aria-pressed') === 'false'");
      await waitFor("document.querySelector('.sensor-mini-chart strong').textContent.includes('45.0')");
      await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape'});
      await waitFor("document.querySelector('.demo-controls-toggle').getAttribute('aria-expanded') === 'false'");
      await send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
      await screenshot('demo-dashboard-mobile.png');
      assert.equal(await evaluate("document.documentElement.scrollWidth <= window.innerWidth"), true);
      await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape'});
      await waitFor("document.querySelector('.posture-modal') === null");
      assert.notEqual(await evaluate("document.body.style.overflow"),'hidden');
      await send('Page.navigate', {url:dashboardOrigin+'/spt/dashboard'});
      await waitFor("document.querySelector('#tracking-chart .timeline') !== null");
      await evaluate("document.querySelectorAll('.posture-view-tabs button')[1].click()");
      await waitFor("document.querySelector('.posture-modal') !== null");
      assert.equal(await evaluate("document.querySelectorAll('.sensor-mini-chart').length"),4);
      console.log('Main and demo: merged tracking, 3D popup, 2D thumbnail, charts, playback, controls, faults and modal cleanup passed.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'diagnostic') {
      await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
      await waitFor("document.querySelector('.banner')?.textContent.includes('Chẩn đoán cảm biến ESP32')");
      await waitFor("document.querySelectorAll('.live-reading:not(:has(small))').length === 1");
      assert.match(await evaluate("document.querySelector('.seated-setup-status').textContent"), /đủ bốn cảm biến/);
      assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"), true);
      await waitFor("document.querySelector('.start-session:not([disabled])') !== null");
      await evaluate("document.querySelector('.start-session').click()");
      await waitFor("document.querySelector('.stop-session:not([disabled])') !== null");
      try {
        await waitFor("document.querySelectorAll('.live-reading:not(:has(small))').length === 1");
        assert.equal(await evaluate("document.querySelector('.livepath') === null"), true);
        await screenshot('diagnostic-esp32.png');
      } finally {
        await evaluate("document.querySelector('.stop-session').click()");
      }
      await waitFor("document.querySelector('.stop-session') === null");
      await send('Page.navigate', { url: dashboardOrigin + '/spt/history' });
      await waitFor("document.querySelector('.history-row')?.textContent.includes('Chẩn đoán cảm biến')");
      await openHistorySession();
      await waitFor("document.querySelector('.history-storage')?.textContent==='Đã lưu tổng hợp'");
      assert.deepEqual(errors, []);
      console.log('ESP32 diagnostic dashboard: one live MPU, START/STOP, and saved final summary.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'wokwi') {
      await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
      await waitFor("document.querySelector('.banner')?.textContent.includes('Dữ liệu mô phỏng qua MQTT') && document.querySelector('.livepath') !== null");
      await evaluate("document.querySelector('.seated-setup-toggle[aria-expanded=false]')?.click()");
      await saveTargetPosture();
      await waitFor("document.querySelector('.seated-capture-progress progress')?.max === 5000");
      await waitFor("document.querySelector('.spt .notice')?.textContent.includes('Đã lưu tư thế')");
      await waitFor("document.querySelector('.comparison-chart .refline') !== null");
      await waitFor("document.querySelector('.start-session:not(:disabled)') !== null");
      await evaluate("document.querySelector('.start-session').click()");
      await waitFor("document.querySelector('.stop-session:not(:disabled)') !== null");
      try {
        await waitFor("document.querySelector('.live-insight strong')?.textContent.includes('°')");
        await screenshot('wokwi-reference.png');
      } finally {
        await evaluate("document.querySelector('.stop-session').click()");
      }
      await waitFor("document.querySelector('.stop-session') === null");
      await send('Page.navigate', { url: dashboardOrigin + '/spt/history' });
      await waitFor("document.querySelector('.history-row')?.textContent.includes('Mô phỏng')");
      await openHistorySession();
      await waitFor("document.querySelector('.history-storage')?.textContent==='Đã lưu tổng hợp' && document.querySelectorAll('.bin').length===6");
      assert.deepEqual(errors, []);
      console.log('PASS: Wokwi firmware captured a stable reference and saved a reference session through MQTT.');
      return;
    }
    if (process.env.SPT_DASHBOARD_MODE === 'connected') {
      await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
      await waitFor("document.querySelector('.livepath') !== null");
      await evaluate("document.querySelector('.seated-setup-toggle[aria-expanded=false]')?.click()");
      assert.match(await evaluate("document.querySelector('.seated-steps').textContent"), /đường cong tự nhiên/);
      assert.equal(await evaluate("document.querySelector('.vertical-reference') === null"), true);
      await saveTargetPosture();
      await waitFor("document.querySelector('.seated-capture-progress progress') !== null");
      assert.equal(await evaluate("document.querySelector('.start-session').disabled"), true);
      await waitFor("document.querySelector('.spt .notice')?.textContent.includes('Đã lưu tư thế')");
      await waitFor("document.querySelector('#seated-setup-title')?.textContent.includes('Tư thế ngồi đã lưu')");
      assert.equal(await evaluate("document.querySelector('.seated-setup-toggle').getAttribute('aria-expanded')"), 'false');
      await send('Page.navigate', { url: dashboardOrigin + '/spt/settings' });
      await waitFor("document.querySelector('.spt .event-row')?.textContent.includes('Ngồi')");
      assert.equal(await evaluate("document.querySelector('.seated-setup-guide').getBoundingClientRect().height > 0"), true);
      await screenshot('connected-settings.png');
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('new Promise(resolve=>setTimeout(resolve,300))');
      await screenshot('connected-settings-mobile.png');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'Connected Settings overflows');
      await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1150, deviceScaleFactor: 1, mobile: false });

      await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
      await waitFor(compactReference);
      await waitFor("document.querySelector('.start-session:not([disabled])') !== null");
      await evaluate("document.querySelector('.start-session').click()");
      await waitFor("document.querySelector('.stop-session:not([disabled])') !== null");
      await waitFor("document.querySelector('.live-insight strong')?.textContent.includes('°')");
      await waitFor("document.querySelector('.livepath') !== null");
      assert.equal(await evaluate("document.querySelectorAll('.comparison-chart .comparison-current, .comparison-chart .refline').length"), 2);
      await screenshot('connected-dashboard.png');
      await evaluate('new Promise(resolve=>setTimeout(resolve,8500))');
      await evaluate("document.querySelector('.stop-session').click()");
      await waitFor("document.querySelector('.stop-session') === null");

      await send('Page.navigate', { url: dashboardOrigin + '/spt/history' });
      await waitFor("document.querySelector('.history-row')?.textContent.includes('Mô phỏng')");
      await openHistorySession();
      await waitFor("document.querySelector('.history-storage')?.textContent==='Đã lưu tổng hợp'");
      await waitFor("document.querySelectorAll('.angle-summary').length === 7 && document.querySelectorAll('.bin').length === 6");
      assert.match(await evaluate("document.querySelector('.spt').textContent"), /Mất dữ liệu.*Vượt ngưỡng · RMS bốn cảm biến|Vượt ngưỡng · RMS bốn cảm biến.*Mất dữ liệu/s);
      await screenshot('connected-history.png');
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('new Promise(resolve=>setTimeout(resolve,300))');
      const viewport = await evaluate(`({
        width: innerWidth, scroll: document.documentElement.scrollWidth,
        overflow: [...document.querySelectorAll('.spt *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1)
          .slice(0,12).map(el=>el.tagName+'.'+String(el.className))
      })`);
      await screenshot('connected-history-mobile.png');
      assert.ok(viewport.scroll <= viewport.width, 'Connected History overflows: ' + JSON.stringify(viewport));
      assert.deepEqual(errors, []);
      console.log('PASS: browser → guided reference → MQTT START/STOP → deviation → persisted History with seven angles, histogram and gap events.');
      return;
    }
    await send('Page.navigate', { url: dashboardOrigin + '/spt/dashboard' });
    await waitFor("document.querySelector('.livepath') !== null");
    assert.equal(await evaluate("document.querySelectorAll('.profile-panel svg').length"), 2);
    assert.match(await evaluate("document.querySelector('.comparison-note').textContent"), /Chưa có tư thế đã lưu/);
    assert.match(await evaluate("document.querySelector('.seated-setup-status').textContent"), /đặt mục tiêu so sánh/);
    assert.equal(await evaluate("document.querySelector('.vertical-reference, .live-insight, .refline') === null"), true);
    assert.equal(await evaluate("document.querySelector('.seated-capture').getBoundingClientRect().height > 0"), true);
    await evaluate("document.querySelector('.start-session').click()");
    await waitFor("document.querySelector('.stop-session:not([disabled])') !== null");
    assert.equal(await evaluate("document.querySelector('.seated-setup') === null"), true);
    await evaluate("document.querySelector('.stop-session').click()");
    await waitFor("document.querySelector('.seated-capture') !== null");
    const curveFitsViewport = await evaluate(`(()=>{
      const plot=document.querySelector('.curve-stage svg');
      const line=document.querySelector('.livepath');
      const plotBounds=plot.getBoundingClientRect();
      const lineBounds=line.getBoundingClientRect();
      return plot.viewBox.baseVal.height>0 && lineBounds.height>100 &&
        lineBounds.top>=plotBounds.top && lineBounds.bottom<=plotBounds.bottom &&
        lineBounds.left>=plotBounds.left && lineBounds.right<=plotBounds.right;
    })()`);
    assert.equal(curveFitsViewport,true,'Curve must be visible and fitted inside SVG');
    await screenshot('dashboard-desktop.png');
    for (const width of [375, 768, 1440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('new Promise(resolve=>setTimeout(resolve,250))');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'Page overflow at ' + width);
      assert.equal(await evaluate("document.querySelectorAll('.sensor-dot').length"), 4);
      const panels = await evaluate("Array.from(document.querySelectorAll('.profile-panel'), panel => { const rect = panel.getBoundingClientRect(); return [rect.left, rect.top]; })");
      if (width === 375) assert.ok(panels[1][1] > panels[0][1]);
      else assert.ok(panels[1][0] > panels[0][0]);
      if (width === 375) {
        await screenshot('dashboard-mobile.png');
        await evaluate("document.querySelector('.curve-stage').scrollIntoView({block:'center'})");
        await screenshot('dashboard-mobile-curve.png');
        await evaluate("document.querySelector('.comparison-stage').scrollIntoView({block:'center'})");
        await screenshot('dashboard-comparison-mobile.png');
        await evaluate('window.scrollTo(0,0)');
      }
    }
    await evaluate("document.querySelector('.simulation-tools').open=true; [...document.querySelectorAll('.simulation-tools button')].find(button=>button.textContent==='Cong C').click()");
    await waitFor("Number.parseFloat(document.querySelectorAll('.live-reading strong')[2]?.textContent) === 8");
    await evaluate("[...document.querySelectorAll('.simulation-tools button')].find(button=>button.textContent==='Cong S').click()");
    await waitFor("Number.parseFloat(document.querySelectorAll('.live-reading strong')[2]?.textContent) < -5");
    await screenshot('dashboard-s-shape.png');
    await saveTargetPosture();
    await waitFor("document.querySelector('#seated-setup-title')?.textContent.includes('Tư thế ngồi đã lưu')");
    await waitFor("document.querySelector('.refline') !== null");
    assert.match(await evaluate("document.querySelector('.posture-legend').textContent"), /Hiện tư thế đã lưu/);
    assert.equal(await evaluate("document.querySelector('.profile-stage .refline') === null"), true);
    const curveLayers = await evaluate("Array.from(document.querySelectorAll('.comparison-chart .refline, .comparison-chart .comparison-current'), path => path.getAttribute('class'))");
    assert.deepEqual(curveLayers, ['refline', 'comparison-current']);
    await screenshot('dashboard-comparison-overlap.png');
    await evaluate("document.querySelector('.comparison-toggle input').click()");
    await waitFor("document.querySelector('.comparison-chart .refline') === null");
    assert.equal(await evaluate("document.querySelectorAll('.comparison-current, .comparison-current-point').length"), 5);
    await evaluate("document.querySelector('.comparison-toggle input').click()");
    await waitFor("document.querySelector('.comparison-chart .refline') !== null");
    const origins = await evaluate("['.comparison-current-point', '.comparison-reference-point'].map(selector => ['cx', 'cy'].map(name => Number(document.querySelector(selector).getAttribute(name))))");
    assert.deepEqual(origins, [[0, 0], [0, 0]]);
    const savedPath = await evaluate("document.querySelector('.comparison-chart .refline').getAttribute('d')");
    await evaluate("[...document.querySelectorAll('.simulation-tools button')].find(button=>button.textContent==='Cong C').click()");
    await waitFor("Number.parseFloat(document.querySelectorAll('.live-reading strong')[2]?.textContent) === 8");
    assert.equal(await evaluate("document.querySelector('.comparison-chart .refline').getAttribute('d')"), savedPath);
    assert.notEqual(await evaluate("document.querySelector('.comparison-current').getAttribute('d')"), savedPath);
    await screenshot('dashboard-comparison.png');
    await evaluate("document.querySelector('.seated-setup-toggle').click()");
    assert.equal(await evaluate("document.querySelector('.seated-capture').getBoundingClientRect().height > 0"), true);
    assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"), true);
    await evaluate("document.querySelector('.start-session').click()");
    await waitFor("document.querySelector('.stop-session:not([disabled])') !== null");
    assert.equal(await evaluate("document.querySelector('.seated-setup') === null"), true);
    await evaluate("document.querySelector('.stop-session').click()");
    await waitFor("document.querySelector('.stop-session') === null");
    await evaluate("[...document.querySelectorAll('.simulation-tools button')].find(button=>button.textContent==='Thiếu cảm biến').click()");
    await waitFor("document.querySelector('.livepath') === null");
    assert.equal(await evaluate("document.querySelector('.comparison-chart') === null"), true);
    assert.equal(await evaluate("document.querySelectorAll('.live-reading:has(small)').length"), 1);
    assert.equal(await evaluate("document.querySelector('.start-session').disabled"), true);
    assert.equal(await evaluate("document.querySelector('.seated-capture').disabled"), true);
    assert.equal(await evaluate("document.querySelector('.live-insight strong').textContent"), '—');
    await evaluate("[...document.querySelectorAll('.simulation-tools button')].find(button=>button.textContent==='Gần thẳng').click()");
    await waitFor("document.querySelector('.livepath') !== null");
    for (const page of ['history', 'progress', 'settings']) {
      await send('Page.navigate', { url: dashboardOrigin + '/spt/' + page });
      await waitFor("document.querySelector('.spt h1') !== null");
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('new Promise(resolve=>setTimeout(resolve,250))');
      if (page === 'history') {
        await openHistorySession();
        await screenshot('history-mobile.png');
      }
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, page + ' overflows');
    }
    assert.equal(await evaluate("document.querySelector('.seated-setup-guide').getBoundingClientRect().height > 0"), true);
    await screenshot('settings-mobile.png');
    await evaluate("[...document.querySelectorAll('.spt button')].find(button=>button.textContent==='Bật nhắc rung').click()");
    await waitFor("[...document.querySelectorAll('.spt button')].some(button=>button.textContent==='Tắt nhắc rung')");
    assert.deepEqual(errors, []);
    console.log('PASS: dashboard at 375/768/1440; seated guidance and capture; START/STOP with and without a reference; missing sensor; no browser errors.');
  } finally {
    if (browser.exitCode === null) {
      const stopped = new Promise(resolve => browser.once('exit', resolve));
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 99999, method: 'Browser.close' }));
      else browser.kill();
      await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 3000))]);
    }
    socket?.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
