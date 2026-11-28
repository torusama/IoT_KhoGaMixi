(function (global) {
  'use strict';
  function create(container) {
    const T = global.THREE;
    if (!T) throw new Error('Không tải được thư viện 3D.');
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = T.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(34, 1, 0.1, 100);
    scene.add(new T.HemisphereLight(0xffffff, 0x8da99b, 2.1));
    const light = new T.DirectionalLight(0xffffff, 2.1); light.position.set(3, 6, 5); scene.add(light);
    const material = new T.MeshStandardMaterial({color:0xa9cdbb, roughness:0.75, metalness:0, side:T.DoubleSide});
    const dark = new T.MeshStandardMaterial({color:0x799e8d, roughness:0.85});
    const lineMaterial = new T.MeshStandardMaterial({color:0x087f68, roughness:0.55});
    const sensorMaterials = [0x8f52a3,0xbe7020,0x4965c7,0x087f6b].map(color => new T.MeshStandardMaterial({color,roughness:0.55}));
    const backdrop = new T.Mesh(new T.CircleGeometry(2.3, 64), new T.MeshBasicMaterial({color:0xe5f0e9}));
    backdrop.rotation.x = -Math.PI / 2; backdrop.position.y = -0.46; scene.add(backdrop);
    let model = null, azimuth = -1.08, elevation = 0.19, drag = null;
    const target = new T.Vector3(0.35, 1.48, 0);
    function positionCamera() {
      const distance = 7.8, horizontal = Math.cos(elevation) * distance;
      camera.position.set(target.x + Math.cos(azimuth) * horizontal, target.y + Math.sin(elevation) * distance, target.z + Math.sin(azimuth) * horizontal);
      camera.lookAt(target); renderer.render(scene, camera);
    }
    function resize() { const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight); renderer.setSize(width,height,false); camera.aspect=width/height; camera.updateProjectionMatrix(); positionCamera(); }
    const observer = new ResizeObserver(resize); observer.observe(container);
    function sphere(group, position, scale, mat) {
      const mesh = new T.Mesh(new T.SphereGeometry(1, 24, 16), mat);
      mesh.position.set(...position); mesh.scale.set(...scale); group.add(mesh); return mesh;
    }
    function update(posture) {
      if (model) { scene.remove(model); model.traverse(object => { if (object.geometry) object.geometry.dispose(); }); model = null; }
      if (!posture) { positionCamera(); return; }
      model = new T.Group(); scene.add(model);
      // x is forward and y is up. No yaw, roll or depth is inferred from pitch.
      const spine = posture.polyline.map(([x,y]) => new T.Vector3(x/100, -y/100, 0));
      const rings = spine.length, sides = 32, vertices = [], indices = [];
      for (let i=0;i<rings;i++) {
        const t=i/(rings-1), point=spine[i];
        const depth=0.28 + 0.10*Math.sin(Math.PI*t), width=0.40+0.20*t;
        for(let j=0;j<=sides;j++) { const angle=2*Math.PI*j/sides; vertices.push(point.x + depth*(1+Math.cos(angle)), point.y, width*Math.sin(angle)); }
      }
      for(let i=0;i<rings-1;i++) for(let j=0;j<sides;j++) {const a=i*(sides+1)+j,b=a+sides+1;indices.push(a,a+1,b,a+1,b+1,b);}
      const geometry = new T.BufferGeometry(); geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3)); geometry.setIndex(indices); geometry.computeVertexNormals();
      model.add(new T.Mesh(geometry,material));
      const backCurve = new T.CatmullRomCurve3(spine);
      model.add(new T.Mesh(new T.TubeGeometry(backCurve, 90, 0.025, 8, false),lineMaterial));
      posture.points.forEach(([x,y], i) => sphere(model,[x/100,-y/100,0],[0.065,0.065,0.065],sensorMaterials[i]));
      const top=spine.at(-1), bottom=spine[0];
      sphere(model,[top.x+0.34,top.y-0.03,0],[0.34,0.19,0.58],material);
      sphere(model,[top.x+0.23,top.y+0.30,0],[0.22,0.29,0.21],material);
      sphere(model,[bottom.x+0.28,bottom.y-0.02,0],[0.39,0.20,0.48],material);
      for (const z of [-0.23,0.23]) {
        sphere(model,[bottom.x+0.74,bottom.y-0.12,z],[0.62,0.15,0.17],material);
        sphere(model,[bottom.x+1.20,bottom.y-0.52,z],[0.13,0.49,0.14],dark);
      }
      positionCamera();
    }
    function down(event) { drag = {x:event.clientX,y:event.clientY}; renderer.domElement.setPointerCapture(event.pointerId); }
    function move(event) { if (!drag) return; azimuth -= (event.clientX-drag.x)*0.009; elevation=Math.max(-0.25,Math.min(0.8,elevation+(event.clientY-drag.y)*0.006)); drag={x:event.clientX,y:event.clientY}; positionCamera(); }
    function up() { drag=null; }
    renderer.domElement.addEventListener('pointerdown',down); renderer.domElement.addEventListener('pointermove',move);
    renderer.domElement.addEventListener('pointerup',up); renderer.domElement.addEventListener('pointercancel',up);
    resize();
    return { update, reset() { azimuth=-1.08; elevation=0.19; positionCamera(); },
      destroy() { observer.disconnect(); update(null); renderer.domElement.removeEventListener('pointerdown',down); renderer.domElement.removeEventListener('pointermove',move); renderer.domElement.removeEventListener('pointerup',up); renderer.domElement.removeEventListener('pointercancel',up); backdrop.geometry.dispose(); backdrop.material.dispose(); [material,dark,lineMaterial,...sensorMaterials].forEach(item=>item.dispose()); renderer.dispose(); renderer.domElement.remove(); } };
  }
  global.createPosture3D = create;
})(window);
