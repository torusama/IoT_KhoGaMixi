'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readCompletion}=require('../../backend/analytics/ai-stream');
function sse(text,size=7){const bytes=new TextEncoder().encode(text);return new Response(new ReadableStream({start(controller){for(let at=0;at<bytes.length;at+=size)controller.enqueue(bytes.slice(at,at+size));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});}
const frame=data=>'data: '+JSON.stringify(data)+'\r\n\r\n';
test('streamed Vietnamese JSON survives split UTF-8 characters, empty frames and fragmented SSE lines',async()=>{
  const expected={overview:'Tư thế ngồi của bạn',assessments:{},reminders:[]},json=JSON.stringify(expected);
  const text=': heartbeat\r\n\r\n'+frame({choices:[]})+frame({choices:[{index:0,delta:{reasoning_content:'Never store private reasoning'}}]})+
    frame({choices:[{index:0,delta:{content:json.slice(0,20)}}]})+frame({choices:[{index:0,delta:{content:json.slice(20)},finish_reason:'stop'}]})+
    frame({choices:[],usage:{prompt_tokens:100,completion_tokens:80,total_tokens:180}})+'data: [DONE]\r\n\r\n';
  const result=await readCompletion(sse(text,1));assert.equal(result.choices[0].finish_reason,'stop');assert.deepEqual(JSON.parse(result.choices[0].message.content),expected);
  assert.equal(result.usage.total_tokens,180);assert.equal(JSON.stringify(result).includes('Never store'),false);
});
test('non-streaming JSON remains compatible; a truncated stream never acquires a fake stop marker',async()=>{
  const plain={choices:[{finish_reason:'stop',message:{content:'{}'}}]};assert.deepEqual(await readCompletion(Response.json(plain)),plain);
  const truncated=await readCompletion(sse(frame({choices:[{delta:{content:'{"overview":'}}]})));
  assert.equal(truncated.choices[0].finish_reason,null);
});
test('provider stream errors and malformed frames fail without leaking upstream messages',async()=>{
  await assert.rejects(readCompletion(sse(frame({error:{message:'upstream-secret'}}))),error=>error.code==='AI_UNAVAILABLE'&&!error.message.includes('secret'));
  await assert.rejects(readCompletion(sse('data: malformed\n\n')));
});
