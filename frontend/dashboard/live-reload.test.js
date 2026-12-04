const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { watchSources } = require('./watch-sources');
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));

test('watcher groups saves, handles atomic replacement, and ignores unchanged bytes', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spt-watch-'));
  const a=path.join(dir,'widget.vue'), b=path.join(dir,'styles.css');
  fs.writeFileSync(a,'before'); fs.writeFileSync(b,'before');
  const events=[], close=watchSources([a,b],changes=>events.push(changes),{interval:25,debounce:80});
  t.after(()=>{close(); fs.rmSync(dir,{recursive:true,force:true});});
  fs.writeFileSync(a+'.tmp','after'); fs.renameSync(a+'.tmp',a); fs.writeFileSync(b,'after');
  for(let i=0;i<60 && !events.length;i++) await pause(25);
  assert.equal(events.length,1); assert.deepEqual(events[0].sort(),[a,b].sort());
  fs.writeFileSync(a,'after'); await pause(200); assert.equal(events.length,1);
  close(); fs.writeFileSync(a,'closed'); await pause(200); assert.equal(events.length,1);
});

test('browser waits through downtime and reloads once after the revision changes', async () => {
  const timers=[], state={}, responses=['a',Error('restarting'),'a','b']; let reloads=0;
  new Function('globalThis','window','location','fetch','setTimeout','clearTimeout','AbortSignal',fs.readFileSync(__dirname+'/live-reload.js','utf8'))(
    state,{addEventListener(){}},{reload(){reloads++;}},async()=>{
      const revision=responses.shift(); if(revision instanceof Error) throw revision;
      return {ok:true,status:200,json:async()=>({revision})};
    },fn=>{timers.push(fn);},()=>{},AbortSignal);
  await pause(0); assert.equal(state.sptLiveReload.revision,'a'); assert.equal(reloads,0);
  for(let i=0;i<3;i++){await timers.shift()(); await pause(0);}
  assert.equal(reloads,1); assert.equal(timers.length,0);
});
