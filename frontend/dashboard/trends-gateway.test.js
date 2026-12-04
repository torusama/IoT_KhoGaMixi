const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createTrendsGateway,createInsightsGateway } = require('./trends-gateway');
const { record } = require('../../tests/backend/analytics-fixtures');

async function request(gateway, url) {
  const response = new EventEmitter();
  response.statusCode = 200;
  response.set = () => response;
  response.status = code => { response.statusCode = code; return response; };
  response.json = body => { response.body = body; response.writableEnded = true; };
  await gateway({ originalUrl: url }, response);
  return response;
}

test('old backend History API supplies real trends and details with authenticated pagination', async () => {
  const first = record('ses_b'), second = record('ses_a', { simulated: true });
  const calls = [];
  const gateway = createTrendsGateway({ baseUrl: 'http://history.test', token: 'server-secret', deviceId: 'esp32_01',
    async fetchImpl(address, options) {
      assert.equal(options.headers.Authorization, 'Bearer server-secret');
      const url = new URL(address); calls.push(url.pathname + url.search);
      let status = 200, body;
      if (url.pathname.startsWith('/api/v1/reports/trends')) {
        status = 404; body = { error: { code: 'NOT_FOUND', message: 'Unknown API route' } };
      } else if (url.pathname === '/api/v1/health') body = { storage: 'file' };
      else if (url.pathname === '/api/v1/sessions') {
        assert.equal(url.searchParams.get('device_id'), 'esp32_01');
        body = url.searchParams.has('before') ? { items: [second.meta], next_cursor: null } : { items: [first.meta], next_cursor: 'ses_b' };
      } else if (url.pathname.endsWith('/events') || url.pathname.endsWith('/keyframes')) body = { items: [], next_cursor: null };
      else if (url.pathname === '/api/v1/sessions/ses_b') body = { ...first, summary: first.final };
      else if (url.pathname === '/api/v1/sessions/ses_a') body = { ...second, summary: second.final };
      else throw new Error('Unexpected request ' + url.pathname);
      return { ok: status === 200, status, json: async () => body };
    }
  });
  const report = await request(gateway, '/spt/analytics/report?preset=all&device_id=other');
  assert.equal(report.statusCode, 200);
  assert.equal(report.body.current.totals.sessionCount, 1);
  assert.equal(report.body.current.totals.validMs, first.final.valid_measurement_ms);
  assert.equal(report.body.storage, 'file');
  assert.ok(calls.some(url => url.includes('before=ses_b')));
  assert.equal(calls.some(url => url.includes('/keyframes')), false);
  const simulated = await request(gateway, '/spt/analytics/report?preset=all&source=simulated');
  assert.equal(simulated.body.current.totals.sessionCount, 1);
  const detail = await request(gateway, '/spt/analytics/sessions/ses_b');
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.id, 'ses_b');
  assert.equal(JSON.stringify(report.body).includes('server-secret'), false);
});

test('AI gateway supports older backends and fixes real requests to the configured device',async()=>{
  let observed;
  const gateway=createInsightsGateway({token:'server-secret',deviceId:'esp32_01',fetchImpl:async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer server-secret');assert.equal(options.method,'GET');assert.equal(new URL(url).pathname,'/api/v1/reports/trends');
    return {status:404,json:async()=>({error:{code:'NOT_FOUND',message:'Unknown API route'}})};
  },analyze:async(analytics,input)=>{observed=input;assert.ok(analytics);return {status:'not_configured',provider:'NVIDIA'};}});
  const response=new EventEmitter();response.set=()=>response;response.status=code=>{response.statusCode=code;return response;};response.json=value=>{response.body=value;return response;};
  await gateway({body:{filters:{device_id:'wrong_device',preset:'7d'}},headers:{}},response);
  assert.equal(observed.filters.device_id,'esp32_01');assert.equal(response.body.status,'not_configured');assert.equal(JSON.stringify(response.body).includes('server-secret'),false);
});
test('AI gateway rejects cross-origin requests and never hides backend authentication failures',async()=>{
  let calls=0;const gateway=createInsightsGateway({token:'server-secret',fetchImpl:async()=>{calls++;return {status:401,json:async()=>({error:{code:'UNAUTHORIZED',message:'No access'}})};},analyze:()=>assert.fail('No fallback on auth failures')});
  const response=()=>{const res=new EventEmitter();res.set=()=>res;res.status=code=>{res.statusCode=code;return res;};res.json=value=>{res.body=value;return res;};return res;};
  const forbidden=response();await gateway({body:{},headers:{origin:'https://untrusted.test',host:'localhost:1881'}},forbidden);
  assert.equal(forbidden.statusCode,403);assert.equal(calls,0);
  const denied=response();await gateway({body:{filters:{}},headers:{}},denied);
  assert.equal(denied.statusCode,401);assert.equal(calls,1);
});
test('real AI requests read a trusted server report then use the current NVIDIA service, never the older backend AI route',async()=>{
  const trusted={current:{habits:{},totals:{sessionCount:7}}};let queries=0;
  const gateway=createInsightsGateway({token:'server-secret',deviceId:'esp32_01',fetchImpl:async(url,options)=>{
    queries++;const request=new URL(url);assert.equal(request.pathname,'/api/v1/reports/trends');assert.equal(options.method,'GET');
    assert.equal(request.searchParams.get('completed_only'),'1');assert.equal(request.searchParams.get('device_id'),'esp32_01');
    return {ok:true,status:200,json:async()=>trusted};
  },analyze:async(analytics,input)=>{assert.equal(await analytics.report(),trusted);assert.equal(input.report.current.totals.sessionCount,999);return {status:'ready',provider:'NVIDIA'};}});
  const res=new EventEmitter();res.set=()=>res;res.status=code=>{res.statusCode=code;return res;};res.json=value=>{res.body=value;return res;};
  await gateway({body:{filters:{device_id:'wrong_device'},report:{current:{totals:{sessionCount:999}}}},headers:{}},res);
  assert.equal(queries,1);assert.equal(res.body.provider,'NVIDIA');
});
test('polling an existing AI job does not fetch History or require the browser to resend sessions',async()=>{
  const gateway=createInsightsGateway({token:'server-secret',deviceId:'esp32_01',fetchImpl:()=>assert.fail('Poll must not fetch History'),analyze:async(analytics,input)=>{
    assert.equal(analytics,null);assert.equal(input.jobId,'test-job');assert.equal(input.preview.sessions,undefined);assert.equal(input.filters.device_id,'esp32_01');return {status:'processing',jobId:'test-job'};
  }});
  const res=new EventEmitter();res.set=()=>res;res.status=code=>{res.statusCode=code;return res;};res.json=value=>{res.body=value;return res;};
  await gateway({body:{jobId:'test-job',preview:{memory_scope:'browser_one_123'}},headers:{}},res);assert.equal(res.body.status,'processing');
});

test('large browser-Demo AI requests bypass the device API even when it is offline',async()=>{
  const source=record('demo_large',{simulated:true});source.meta.device_id='browser_demo';
  // Model the size of a real set of accumulated Demo summaries.
  const sessions=Array.from({length:14},(_,i)=>({...structuredClone(source),meta:{...source.meta,session_id:'demo_'+i},analytics_v1:{padding:'x'.repeat(6000)}}));
  const body={preview:{sessions,filters:{preset:'all',grouping:'day'}}};assert.ok(Buffer.byteLength(JSON.stringify(body))>32768);
  let analyses=0;const gateway=createInsightsGateway({token:'server-secret',fetchImpl:async()=>assert.fail('Demo must not depend on the device API'),analyze:async(analytics,input)=>{
    analyses++;assert.equal(analytics,null);assert.equal(input.preview.sessions.length,14);return {status:'ready',provider:'Groq',feedback:{overview:'Synthetic test feedback'}};
  }});
  const res=new EventEmitter();res.set=()=>res;res.status=code=>{res.statusCode=code;return res;};res.json=value=>{res.body=value;return res;};
  await gateway({body,headers:{}},res);assert.equal(analyses,1);assert.equal(res.body.status,'ready');
});
test('non-JSON device API failures are reported distinctly instead of a generic AI 503',async()=>{
  const gateway=createInsightsGateway({token:'server-secret',fetchImpl:async()=>({status:500,json:async()=>{throw new SyntaxError('Plain-text body limit error');}}),analyze:()=>assert.fail('No fallback on failed real history')});
  const res=new EventEmitter();res.set=()=>res;res.status=code=>{res.statusCode=code;return res;};res.json=value=>{res.body=value;return res;};
  await gateway({body:{filters:{}},headers:{}},res);assert.equal(res.statusCode,502);assert.equal(res.body.error.code,'AI_BACKEND_RESPONSE_INVALID');
});

test('authentication failures and missing sessions never trigger old-route compatibility', async () => {
  for (const status of [401, 403, 404, 503]) {
    let calls = 0;
    const body = { error: { code: status === 404 ? 'SESSION_NOT_FOUND' : 'UNAVAILABLE', message: 'Request failed' } };
    const gateway = createTrendsGateway({ token: 'server-secret', async fetchImpl() {
      calls++; return { status, ok: false, json: async () => body };
    }});
    const response = await request(gateway, '/spt/analytics/sessions/missing');
    assert.equal(response.statusCode, status);
    assert.equal(calls, 1);
    assert.deepEqual(response.body, body);
  }
});

test('older successful trend reports are upgraded through History to include habit charts',async()=>{
  const saved=record('saved');saved.final.histogram_ms=[30000,18000,0,12000,0,0];
  const gateway=createTrendsGateway({token:'server-secret',deviceId:'esp32_01',async fetchImpl(address){
    const url=new URL(address);let body;
    if(url.pathname.endsWith('/reports/trends'))body={version:1,current:{totals:{},rows:[]}};
    else if(url.pathname.endsWith('/health'))body={storage:'file'};
    else if(url.pathname==='/api/v1/sessions')body={items:[saved.meta],next_cursor:null};
    else if(url.pathname==='/api/v1/sessions/saved')body=saved;
    else if(url.pathname.endsWith('/events'))body={items:[],next_cursor:null};
    else throw Error('Unexpected endpoint '+url.pathname);
    return {ok:true,status:200,json:async()=>body};
  }});
  const response=await request(gateway,'/spt/analytics/report?preset=all&grouping=session&completed_only=1');
  assert.equal(response.statusCode,200);assert.equal(response.body.current.habits.sessions.length,1);
  assert.equal(response.body.current.habits.distribution.coverageMs,60000);
  assert.equal(response.body.current.habits.composition.reduce((sum,item)=>sum+item.ms,0),60000);
});
