const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {spawn,spawnSync,execFile} = require('node:child_process');
const {promisify} = require('node:util');
const root=path.resolve(__dirname,'../..'), source=path.join(root,'frontend/dashboard');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('real dashboard rebuilds/restarts only when needed, recovers from build errors, and reloads Chrome', {timeout:90000}, async t => {
  const runtime=path.join(root,'.runtime'); fs.mkdirSync(runtime,{recursive:true});
  const fixture=fs.mkdtempSync(path.join(runtime,'watch-test-')), target=path.join(fixture,'frontend/dashboard');
  function copy(from,to) {
    fs.mkdirSync(to,{recursive:true});
    for(const entry of fs.readdirSync(from,{withFileTypes:true})) {
      if(['node_modules','.runtime'].includes(entry.name)) continue;
      const src=path.join(from,entry.name), dst=path.join(to,entry.name);
      if(entry.isDirectory()) copy(src,dst); else fs.copyFileSync(src,dst);
    }
  }
  copy(source,target);
  copy(path.join(root,'frontend/assets/js'),path.join(fixture,'frontend/assets/js'));
  copy(path.join(root,'shared'),path.join(fixture,'shared'));
  // The dashboard now bundles the shared Demo recorder and loads AI/History
  // modules at startup. Copy source only, keeping the fixture free of local env/secrets.
  for(const folder of ['analytics','logic','integrations'])copy(path.join(root,'backend',folder),path.join(fixture,'backend',folder));
  fs.symlinkSync(path.join(source,'node_modules'),path.join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
  const port=await new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(()=>resolve(p));});});
  const origin=`http://127.0.0.1:${port}`;
  let logs='';
  const child=spawn(process.execPath,['run-dashboard.js','demo'],{cwd:target,env:{...process.env,SPT_PORT:String(port),SPT_WATCH:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',b=>{logs+=b;}); child.stderr.on('data',b=>{logs+=b;});
  t.after(async()=>{
    if(child.exitCode===null){
      const exited=new Promise(resolve=>child.once('exit',resolve));
      if(process.platform==='win32') spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
      else child.kill('SIGTERM');
      await exited;
    }
    assert.ok(path.resolve(fixture).startsWith(path.resolve(runtime)+path.sep));
    fs.rmSync(fixture,{recursive:true,force:true});
  });
  async function version(){try{const r=await fetch(origin+'/spt/dev/version');return r.ok?(await r.json()).revision:null;}catch{return null;}}
  async function until(check){const end=Date.now()+20000;while(Date.now()<end){if(await check())return;await pause(100);}throw Error('Watch timeout:\n'+logs.slice(-5000));}
  await until(async()=>!!await version());
  let revision=await version();
  const starts=()=>logs.split('Started flows').length-1;
  assert.equal(starts(),1);

  const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/usr/bin/google-chrome');
  if(fs.existsSync(chrome)) {
    const result=await promisify(execFile)(process.execPath,[path.join(__dirname,'dashboard-browser.js')],{
      env:{...process.env,SPT_DASHBOARD_MODE:'auto-reload',SPT_DASHBOARD_ORIGIN:origin,SPT_RELOAD_FIXTURE:fixture},windowsHide:true,timeout:25000
    });
    assert.match(result.stdout,/Browser automatically reloaded/);
    assert.equal(starts(),1,'3D JS edits do not restart Node-RED');
  }

  revision=await version();
  fs.appendFileSync(path.join(target,'styles.css'),'\n/* isolated style reload test */\n');
  await until(async()=>{const v=await version();return v && v!==revision;});
  assert.equal(starts(),2);
  assert.ok(fs.readFileSync(path.join(target,'flows_spt_frontend.json'),'utf8').includes('isolated style reload test'));
  revision=await version(); await pause(1500); assert.equal(await version(),revision,'generated flow causes no restart loop');

  const buildFile=path.join(target,'build-flow.js'), original=fs.readFileSync(buildFile,'utf8');
  fs.writeFileSync(buildFile,"throw new Error('fixture build failure');\n");
  await until(()=>logs.includes('fixture build failure'));
  assert.equal(await version(),revision,'previous dashboard remains available after a build failure');
  assert.equal(starts(),2);
  fs.writeFileSync(buildFile,original);
  await until(async()=>{const v=await version();return v && v!==revision;});
  assert.equal(starts(),3);
  console.log('Live reload: browser reload, asset-only updates, rebuilt CSS, build recovery and no restart loop passed.');
});
