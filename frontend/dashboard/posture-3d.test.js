const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const T = require('./node_modules/three/build/three.cjs');
const math = require('./view-math');

test('3D reuses the body mesh, keeps sensor positions, and releases resources', () => {
  let scene, disposed = 0, removed = false;
  class Renderer {
    constructor() { this.shadowMap={}; this.domElement={addEventListener(){},removeEventListener(){},remove(){removed=true;}}; }
    setPixelRatio() {} setSize() {} render(value) { scene=value; } dispose() { disposed++; }
  }
  const window = {THREE:{...T,WebGLRenderer:Renderer}};
  new Function('window','ResizeObserver',fs.readFileSync(__dirname+'/posture-3d.js','utf8'))(window,class {observe(){} disconnect(){}});
  const viewer=window.createPosture3D({appendChild(){},clientWidth:1000,clientHeight:600});
  const state={mode:'demo',valid:true,sensorStatus:['ok','ok','ok','ok'],distances:[100,100,100]};
  const first=math.posture(state,[0,0,0,0]);
  const initial=performance.now(); viewer.update(first);
  const buildMs=performance.now()-initial;
  const model=scene.children.find(child=>child.isGroup), mesh=model.children.find(child=>child.isMesh);
  const geometry=mesh.geometry, buffer=geometry.attributes.position.array, original=buffer.slice();
  let geometryDisposed=0; geometry.addEventListener('dispose',()=>geometryDisposed++);
  const start=performance.now();
  for(let i=0;i<20;i++) {
    state.distances=[150,100,70];
    const posture=math.posture(state,[30+i,10,-8,2]); viewer.update(posture);
    assert.equal(mesh.geometry,geometry); assert.equal(geometry.attributes.position.array,buffer);
    for(const pad of model.children.filter(child=>child.userData.sensor)) {
      const data=pad.userData.sensor, point=posture.points[data.index];
      const x=pad.position.x+Math.cos(pad.rotation.z)*data.off*0.06;
      const y=pad.position.y+Math.sin(pad.rotation.z)*data.off*0.06;
      assert.ok(Math.abs(x-point[0]/100)<1e-5); assert.ok(Math.abs(y+point[1]/100)<1e-5);
    }
  }
  const updateMs=(performance.now()-start)/20;
  assert.notDeepEqual(buffer,original); assert.ok(buffer.every(Number.isFinite)); assert.equal(geometryDisposed,0);
  viewer.update(null); assert.equal(model.visible,false);
  viewer.update(first); assert.equal(model.visible,true); assert.equal(mesh.geometry,geometry);
  viewer.destroy(); assert.equal(geometryDisposed,1); assert.equal(disposed,1); assert.equal(removed,true);
  console.log(`3D CPU: build ${buildMs.toFixed(1)}ms, mean update ${updateMs.toFixed(1)}ms; no mesh rebuilds during 20 updates.`);
});
