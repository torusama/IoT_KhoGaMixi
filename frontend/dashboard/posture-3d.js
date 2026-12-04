(function (global) {
  'use strict';
  // Mặc định nhìn ngang từ bên hông (người quay mặt sang phải, giống màn 2D) để thấy rõ đường cong lưng.
  const defaultAzimuth = 1.8;
  const defaultElevation = 0.14;
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

  function create(container) {
    const T = global.THREE;
    if (!T) throw new Error('Không tải được thư viện 3D.');
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(34, 1, 0.1, 200);

    // Ánh sáng
    scene.add(new T.HemisphereLight(0xffffff, 0xaebdb5, 1.7));
    const light = new T.DirectionalLight(0xffffff, 1.7); light.castShadow = true; light.shadow.mapSize.set(1024, 1024);
    scene.add(light, light.target);
    const fill = new T.DirectionalLight(0xeaf6ef, 1.1); scene.add(fill);

    // Vật liệu: cả người là một mặt lưới duy nhất; chốt MPU nhỏ, tông xanh xám trầm
    const std = (color, roughness = 0.75, extra = {}) => new T.MeshStandardMaterial(Object.assign({ color, roughness, metalness: 0 }, extra));
    const gridStep = { value: 1 };
    const bodyMaterial = std(0xf4f6f5, 0.85);
    bodyMaterial.extensions = { derivatives: true };
    bodyMaterial.onBeforeCompile = shader => { // lưới cắt theo 3 mặt phẳng nên chạy liền qua mọi bộ phận
      shader.uniforms.uStep = gridStep;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;\nvarying vec3 vN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;\nvN = normal;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;\nvarying vec3 vN;\nuniform float uStep;')
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 g = vP / uStep;
        vec3 gw = max(fwidth(g), vec3(1e-5));
        vec3 line = 1.0 - clamp(abs(fract(g - 0.5) - 0.5) / gw - 0.3, 0.0, 1.0);
        line *= 1.0 - smoothstep(vec3(0.72), vec3(0.92), abs(normalize(vN)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.48, 0.58, 0.55), max(line.x, max(line.y, line.z)) * 0.75);`);
    };
    const lineMaterial = std(0x8fa8ad, 0.6);
    const sensorMaterial = std(0x3f5f6b, 0.45);
    const rimMaterial = std(0xffffff, 0.6);
    const plumbMaterial = new T.LineDashedMaterial({ color: 0x5d6e66, transparent: true, opacity: 0.6, dashSize: 1, gapSize: 1 });
    const backdropMaterial = new T.MeshBasicMaterial({ color: 0xe9ecef });
    const shadowCatcher = new T.ShadowMaterial({ opacity: 0.13 });
    const allMaterials = [bodyMaterial, lineMaterial, sensorMaterial, rimMaterial, plumbMaterial, backdropMaterial, shadowCatcher];

    // Hình dùng chung
    const sphereGeo = new T.SphereGeometry(1, 32, 20);
    const discGeo = new T.CircleGeometry(1, 64);
    const backdrop = new T.Mesh(discGeo, backdropMaterial); backdrop.rotation.x = -Math.PI / 2; scene.add(backdrop);
    const floorShadow = new T.Mesh(discGeo, shadowCatcher); floorShadow.rotation.x = -Math.PI / 2; floorShadow.receiveShadow = true; scene.add(floorShadow);

    let model = null, owned = [], lastKey = '', azimuth = defaultAzimuth, elevation = defaultElevation, drag = null;
    const frame = { k: 0.056, target: new T.Vector3(0.5, 0.5, 0) };

    function positionCamera() {
      const dist = frame.k * Math.max(278, 235 / camera.aspect);
      const horizontal = Math.cos(elevation) * dist, target = frame.target;
      camera.position.set(target.x + Math.cos(azimuth) * horizontal, target.y + Math.sin(elevation) * dist, target.z + Math.sin(azimuth) * horizontal);
      camera.near = dist * 0.05; camera.far = dist * 8; camera.updateProjectionMatrix();
      camera.lookAt(target); renderer.render(scene, camera);
    }
    function resize() { const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); positionCamera(); }
    const observer = new ResizeObserver(resize); observer.observe(container);

    function clear() {
      if (model) { scene.remove(model); owned.forEach(g => g.dispose()); model = null; owned = []; }
    }

    const keyProfile = keys => u => {
      if (u <= keys[0][0]) return keys[0][1];
      for (let i = 1; i < keys.length; i++) if (u <= keys[i][0]) { const [u0, r0] = keys[i - 1], [u1, r1] = keys[i]; return r0 + (r1 - r0) * smooth(u0, u1, u); }
      return keys[keys.length - 1][1];
    };
    const smin = (a, b, r) => { const h = Math.max(0, r - Math.abs(a - b)) / r; return Math.min(a, b) - h * h * r * 0.25; };

    // Căn bậc hai nhanh hơn Math.hypot nhiều lần trong vòng lặp nóng
    const len3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
    // Ở xa hộp bao thì trả luôn khoảng cách tới hộp, khỏi tính chi tiết
    function boxed(f, points, pad) {
      const lo = points[0].clone(), hi = points[0].clone(); points.forEach(p => { lo.min(p); hi.max(p); });
      lo.subScalar(pad); hi.addScalar(pad);
      return (x, y, z) => {
        const dx = Math.max(lo.x - x, x - hi.x, 0), dy = Math.max(lo.y - y, y - hi.y, 0), dz = Math.max(lo.z - z, z - hi.z, 0), q = dx * dx + dy * dy + dz * dz;
        return q > pad * pad * 0.25 ? Math.sqrt(q) + pad * 0.5 : f(x, y, z);
      };
    }
    // Một đoạn chi: nón bo tròn từ a đến b; sy < 1 làm dẹt theo chiều đứng (bàn tay, bàn chân)
    function cone(a, b, ra, rb, sy = 1) {
      const ax = a.x, ay = a.y / sy, az = a.z, dx = b.x - ax, dy = b.y / sy - ay, dz = b.z - az, l2 = dx * dx + dy * dy + dz * dz || 1e-9;
      return (x, y, z) => {
        const px = x - ax, py = y / sy - ay, pz = z - az, t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / l2));
        return (len3(px - dx * t, py - dy * t, pz - dz * t) - ra - (rb - ra) * t) * Math.min(1, sy);
      };
    }
    // Chi đi qua nhiều khớp, bán kính đổi mượt theo chiều dài
    function limb(joints, prof, k, parts = 9) {
      const len = [0];
      for (let i = 1; i < joints.length; i++) len.push(len[i - 1] + joints[i].distanceTo(joints[i - 1]));
      const total = len[len.length - 1], list = [];
      for (let i = 1; i < joints.length; i++) for (let j = 0; j < parts; j++) {
        const u0 = j / parts, u1 = (j + 1) / parts, at = u => joints[i - 1].clone().lerp(joints[i], u), r = u => prof((len[i - 1] + (len[i] - len[i - 1]) * u) / total) * k;
        list.push(cone(at(u0), at(u1), r(u0), r(u1)));
      }
      return (x, y, z) => { let d = Infinity; for (const f of list) d = Math.min(d, f(x, y, z)); return d; };
    }

    // Dựng MỘT mặt lưới liền từ trường khoảng cách (surface nets); bỏ qua nhanh các khối ở xa bề mặt
    function polygonize(sdf, min, max, h) {
      const nx = Math.ceil((max.x - min.x) / h) + 1, ny = Math.ceil((max.y - min.y) / h) + 1, nz = Math.ceil((max.z - min.z) / h) + 1;
      const val = new Float32Array(nx * ny * nz), id = (i, j, l) => i + nx * (j + ny * l), B = 4;
      for (let l0 = 0; l0 < nz; l0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
        const c = sdf(min.x + (i0 + 1.5) * h, min.y + (j0 + 1.5) * h, min.z + (l0 + 1.5) * h), far = Math.abs(c) > h * 5;
        for (let l = l0; l < Math.min(nz, l0 + B); l++) for (let j = j0; j < Math.min(ny, j0 + B); j++) for (let i = i0; i < Math.min(nx, i0 + B); i++)
          val[id(i, j, l)] = far ? c : sdf(min.x + i * h, min.y + j * h, min.z + l * h);
      }
      const vert = new Int32Array(nx * ny * nz).fill(-1), pos = [], nrm = [], idx = [], e = h * 0.5;
      const grad = (x, y, z) => { const g = [sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)], n = len3(g[0], g[1], g[2]) || 1; return g.map(c => c / n); };
      const corner = [0, 1, 2, 3, 4, 5, 6, 7].map(c => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
      const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
      const cv = new Array(8);
      for (let l = 0; l < nz - 1; l++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) { const o = corner[c]; cv[c] = val[id(i + o[0], j + o[1], l + o[2])]; if (cv[c] < 0) mask |= 1 << c; }
        if (mask === 0 || mask === 255) continue;
        let x = 0, y = 0, z = 0, n = 0;
        for (const [a, b] of edges) {
          if ((cv[a] < 0) === (cv[b] < 0)) continue;
          const t = cv[a] / (cv[a] - cv[b]), p = corner[a], q = corner[b];
          x += p[0] + (q[0] - p[0]) * t; y += p[1] + (q[1] - p[1]) * t; z += p[2] + (q[2] - p[2]) * t; n++;
        }
        x = min.x + (i + x / n) * h; y = min.y + (j + y / n) * h; z = min.z + (l + z / n) * h;
        const g = grad(x, y, z), d = Math.max(-e, Math.min(e, sdf(x, y, z)));
        vert[id(i, j, l)] = pos.length / 3; pos.push(x - g[0] * d, y - g[1] * d, z - g[2] * d); nrm.push(...g);
      }
      const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
      for (let l = 0; l < nz - 1; l++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const s = val[id(i, j, l)] < 0;
        if (j && l && s !== (val[id(i + 1, j, l)] < 0)) quad(vert[id(i, j - 1, l - 1)], vert[id(i, j, l - 1)], vert[id(i, j, l)], vert[id(i, j - 1, l)], !s);
        if (i && l && s !== (val[id(i, j + 1, l)] < 0)) quad(vert[id(i - 1, j, l - 1)], vert[id(i - 1, j, l)], vert[id(i, j, l)], vert[id(i, j, l - 1)], !s);
        if (i && j && s !== (val[id(i, j, l + 1)] < 0)) quad(vert[id(i - 1, j - 1, l)], vert[id(i, j - 1, l)], vert[id(i, j, l)], vert[id(i - 1, j, l)], !s);
      }
      const geo = new T.BufferGeometry(); owned.push(geo);
      geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.Float32BufferAttribute(nrm, 3)); geo.setIndex(idx);
      return geo;
    }

    let bindings = null;
    // Build the seamless rest mesh once. Updates only bend existing buffers;
    // acquisition and slider changes must never rerun surface-net extraction.
    function update(posture) {
      if (!posture?.polyline || posture.polyline.length < 2) {
        if (model) model.visible = false;
        lastKey = ''; positionCamera(); return;
      }
      const key = JSON.stringify([posture.polyline, posture.points]);
      if (key === lastKey) return;
      if (!bindings) {
        build({polyline:[[0,0],[0,-300]], points:[[0,0],[0,-100],[0,-200],[0,-300]]});
        bindings = model.children.filter(mesh => mesh.isMesh && mesh.geometry !== sphereGeo).map(mesh => {
          mesh.frustumCulled = false;
          return { mesh, positions:mesh.geometry.attributes.position.array.slice(), normals:mesh.geometry.attributes.normal?.array.slice() };
        });
      }
      lastKey = key; model.visible = true;
      const raw = posture.polyline.map(([x,y]) => new T.Vector3(x/100,-y/100,0));
      if (raw[0].y > raw[raw.length-1].y) raw.reverse();
      const points = raw.filter((p,i) => !i || p.distanceToSquared(raw[i-1]) > 1e-10);
      if (points.length < 2) { model.visible = false; positionCamera(); return; }
      const curve = new T.CatmullRomCurve3(points,false,'centripetal');
      const count = 128, lut = [];
      for (let i=0;i<=count;i++) {
        const u=i/count, p=curve.getPointAt(u), t=curve.getTangentAt(u);
        const angle=Math.atan2(-t.x,t.y)*smooth(0,0.12,u);
        lut.push({x:p.x,y:p.y,c:Math.cos(angle),s:Math.sin(angle)});
      }
      for (const binding of bindings) {
        const geo=binding.mesh.geometry, dst=geo.attributes.position.array, src=binding.positions;
        const normals=geo.attributes.normal?.array, baseNormals=binding.normals;
        for (let j=0;j<src.length;j+=3) {
          const x=src[j], y=src[j+1], u=Math.max(0,Math.min(1,y/3)), f=u*count;
          const a=lut[Math.min(count-1,Math.floor(f))], b=lut[Math.min(count,Math.floor(f)+1)], mix=f-Math.min(count-1,Math.floor(f));
          const c=a.c+(b.c-a.c)*mix, sn=a.s+(b.s-a.s)*mix, extra=y-u*3;
          dst[j]=a.x+(b.x-a.x)*mix+c*x-sn*extra;
          dst[j+1]=a.y+(b.y-a.y)*mix+sn*x+c*extra;
          if (normals && baseNormals) {
            normals[j]=c*baseNormals[j]-sn*baseNormals[j+1]; normals[j+1]=sn*baseNormals[j]+c*baseNormals[j+1];
          }
        }
        geo.attributes.position.needsUpdate=true;
        if (normals) geo.attributes.normal.needsUpdate=true;
      }
      // Sensor pads use the exact measured positions, including changed spacing.
      const samples=lut.map(p => new T.Vector3(p.x,p.y,0));
      for (const mesh of model.children) if (mesh.userData.sensor) {
        const data=mesh.userData.sensor, point=posture.points?.[data.index];
        if (!point) continue;
        const p=new T.Vector3(point[0]/100,-point[1]/100,0);
        let nearest=0, best=Infinity;
        samples.forEach((sample,i) => { const d=sample.distanceToSquared(p); if(d<best){best=d;nearest=i;} });
        const basis=lut[nearest];
        mesh.position.copy(p).add(new T.Vector3(basis.c,basis.s,0).multiplyScalar(-data.off*frame.k));
        mesh.rotation.z=Math.atan2(basis.s,basis.c);
      }
      positionCamera();
    }

    function build(posture) {
      // Dữ liệu cảm biến gần như không đổi (< 1 mm) thì khỏi dựng lại lưới
      const key = JSON.stringify(posture && [posture.polyline, posture.points], (_, n) => typeof n === 'number' ? Math.round(n * 10) / 10 : n);
      if (model && key === lastKey) return;
      lastKey = key;
      clear();
      if (!posture || !posture.polyline || posture.polyline.length < 2) { positionCamera(); return; }
      // x là hướng phía trước, y hướng lên. Không suy ra xoay/lệch ngang từ pitch.
      const raw = posture.polyline.map(([x, y]) => new T.Vector3(x / 100, -y / 100, 0));
      if (raw[0].y > raw[raw.length - 1].y) raw.reverse();
      const pts = [raw[0]];
      for (const p of raw) if (p.distanceTo(pts[pts.length - 1]) > 1e-4) pts.push(p);
      if (pts.length < 2) { positionCamera(); return; }
      const curve = new T.CatmullRomCurve3(pts, false, 'centripetal');
      const L = curve.getLength();
      if (!(L > 0)) { positionCamera(); return; }
      const k = L / 50; // 1 cm của người thật (lưng ~50 cm) = k đơn vị
      const v = (x, y, z = 0) => new T.Vector3(x, y, z);
      const sc = (a, b, c) => [a * k, b * k, c * k];
      const Z = v(0, 0, 1), Y = v(0, 1, 0);

      model = new T.Group(); scene.add(model);
      const put = (mesh, cast = true) => { mesh.castShadow = cast; model.add(mesh); return mesh; };
      const ball = (pos, scale, mat, cast = true) => { const m = new T.Mesh(sphereGeo, mat); m.position.copy(pos); m.scale.set(...scale); return put(m, cast); };

      // Ống thon theo đường cong, bán kính đổi mượt, hai đầu bo tròn
      function tube(path, prof1, prof2, o = {}) {
        const S = o.segs || 60, P = [], cum = [0];
        for (let i = 0; i < S; i++) P.push(path.getPoint(i / (S - 1)));
        for (let i = 1; i < S; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1]));
        const total = cum[S - 1]; if (!(total > 0)) return;
        const tan = P.map((p, i) => P[Math.min(S - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize());
        let a1 = o.axes ? o.axes[0] : Z.clone().addScaledVector(tan[0], -Z.dot(tan[0]));
        if (a1.lengthSq() < 1e-6) a1 = v(1, 0, 0); a1 = a1.clone().normalize();
        const caps = o.caps || [true, true], c0 = Math.max(prof1(0), prof2(0)) * k * 0.95, c1 = Math.max(prof1(1), prof2(1)) * k * 0.95;
        const rings = [];
        for (let i = 0; i < S; i++) {
          if (i > 0 && !o.axes) a1.applyQuaternion(new T.Quaternion().setFromUnitVectors(tan[i - 1], tan[i]));
          const a2 = o.axes ? o.axes[1] : new T.Vector3().crossVectors(tan[i], a1).normalize();
          const u = cum[i] / total, f = capF(cum[i], c0, caps[0]) * capF(total - cum[i], c1, caps[1]);
          rings.push({ c: P[i], a1: a1.clone(), a2, r1: prof1(u) * k * f, r2: prof2(u) * k * f });
        }
        return put(loft(rings, o.sides || 28, o.nu || 14, o.step || 4, k));
      }

      // Lấy mẫu đều dọc đường lưng
      const N = 72, samples = [];
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1), p = curve.getPointAt(u), tan = curve.getTangentAt(u).setZ(0).normalize();
        samples.push({ t: u, p, tan, n: v(tan.y, -tan.x, 0) });
      }
      const bottom = samples[0], top = samples[N - 1];
      const hw = t => { // nửa bề ngang thân (cm): hông, eo, ngực, vai, rồi thon dần vào cổ
        let w = 16.2 + 3.2 * smooth(0.4, 0.8, t) - 1.8 * bump(t, 0.3, 0.17) - 2.6 * (1 - smooth(0, 0.2, t));
        return w * (1 - 0.69 * smooth(0.78, 1.02, t));
      };
      const dp = t => { // nửa độ dày thân (cm)
        const d = 10.3 + 1.6 * Math.sin(Math.PI * t) + 0.5 * bump(t, 0.65, 0.25) - 1.6 * (1 - smooth(0, 0.25, t));
        return d * (1 - 0.47 * smooth(0.88, 1, t));
      };

      // Thân: mặt lưng bám đúng đường cong đo được
      const M = 28, spine = [];
      for (let i = 0; i < M; i++) { const s = samples[Math.round(i / (M - 1) * (N - 1))], d = dp(s.t) * k; spine.push({ x: s.p.x, y: s.p.y, nx: s.n.x, ny: s.n.y, d, w: hw(s.t) * k }); }
      const torso = (x, y, z) => {
        let best = Infinity, bi = 0, bt = 0, raw = 0;
        for (let i = 0; i < M - 1; i++) {
          const a = spine[i], b = spine[i + 1], dx = b.x - a.x, dy = b.y - a.y, r = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), t = Math.max(0, Math.min(1, r));
          const q = (x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2;
          if (q < best) { best = q; bi = i; bt = t; raw = r; }
        }
        const a = spine[bi], b = spine[bi + 1], d = a.d + (b.d - a.d) * bt, w = a.w + (b.w - a.w) * bt;
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy);
        const beyond = (bi === 0 && raw < 0) ? -raw * len : (bi === M - 2 && raw > 1) ? (raw - 1) * len : 0;
        const nxm = a.nx + (b.nx - a.nx) * bt, nym = a.ny + (b.ny - a.ny) * bt;
        const side = (x - a.x - dx * bt) * nxm + (y - a.y - dy * bt) * nym < 0 ? -1 : 1;
        const across = side * Math.sqrt(Math.max(0, best - beyond * beyond)) - d; // tính từ mặt lưng vào tâm thân
        const q = len3(across / d, z / w, beyond / ((bi === 0 ? 4.5 : 3) * k));
        return (q - 1) * Math.min(d, w);
      };

      // Chân: hông -> gối -> cổ chân -> bàn chân liền nhau
      const pelvisC = bottom.p.clone().addScaledVector(bottom.n, 9 * k).add(v(0, -1 * k, 0));
      const legProf = keyProfile([[0, 6.8], [0.22, 7.1], [0.45, 5.1], [0.5, 5.3], [0.55, 5.0], [0.66, 5.9], [0.9, 3.6], [1, 3.4]]);
      const legs = [], feet = [];
      let feetY = 0;
      for (const side of [-1, 1]) {
        const hip = pelvisC.clone().add(v(0, 0, side * 8.4 * k));
        const knee = hip.clone().add(v(46 * k, -2 * k, side * 3.4 * k));
        const ankle = knee.clone().add(v(0.5 * k, -49 * k, 0));
        const leg = limb([hip.clone().add(v(4 * k, 0.8 * k, 0)), knee, ankle], legProf, k);
        const heel = ankle.clone().add(v(-1.5 * k, -4.6 * k, 0)), ball = ankle.clone().add(v(10 * k, -5.8 * k, side * 0.8 * k)), toe = ankle.clone().add(v(16.5 * k, -6.4 * k, side * 1.2 * k));
        const sole = cone(heel, ball, 3.9 * k, 4.4 * k, 0.78), front = cone(ball, toe, 4.4 * k, 3.4 * k, 0.6), instep = cone(ankle, ball, 3.3 * k, 2.6 * k);
        const foot = (x, y, z) => smin(smin(sole(x, y, z), front(x, y, z), 1.5 * k), instep(x, y, z), 3 * k);
        legs.push(boxed(leg, [hip, knee, ankle], 13 * k)); feet.push(boxed(foot, [ankle, heel, ball, toe], 10 * k));
        feetY = ankle.y - 8.3 * k;
      }

      // Cổ và đầu trơn (không mặt)
      const topC = top.p.clone().addScaledVector(top.n, dp(1) * k);
      const neckDir = top.tan.clone().addScaledVector(top.n, 0.15).normalize().lerp(Y, 0.35).normalize();
      const neckTop = topC.clone().addScaledVector(neckDir, 7.5 * k);
      const neck = cone(topC.clone().addScaledVector(top.tan, -2 * k), neckTop, 6 * k, 5.1 * k);
      const headC = neckTop.clone().addScaledVector(neckDir, 7 * k).add(v(1.5 * k, 0, 0));
      const hx = neckDir.y, hy = -neckDir.x; // trục ngang của đầu, nghiêng theo cổ
      const head = (x, y, z) => { // khối trứng trơn
        const px = x - headC.x, py = y - headC.y, a = px * hx + py * hy, b = px * neckDir.x + py * neckDir.y;
        const rw = (b < 0 ? 1 - 0.2 * Math.min(1, -b / (11 * k)) : 1);
        return (len3(a / (9.7 * k * rw), b / (11.8 * k), z / (8.5 * k * rw)) - 1) * 7.6 * k;
      };

      const upper = boxed((x, y, z) => smin(neck(x, y, z), head(x, y, z), 2.5 * k), [topC, neckTop, headC], 14 * k);

      // Vai, tay, bàn tay (có ngón cái) đặt lên đùi
      const sShoulder = samples[Math.round(0.81 * (N - 1))], shoulderW = hw(0.8);
      const hipTop = pelvisC.y + 7 * k;
      const armProf = keyProfile([[0, 4.5], [0.25, 4.1], [0.5, 3.5], [0.65, 3.6], [1, 2.5]]);
      const arms = [];
      for (const side of [-1, 1]) {
        const S = sShoulder.p.clone().addScaledVector(sShoulder.n, dp(0.81) * k); S.z = side * (shoulderW - 0.6) * k;
        const root = S.clone().addScaledVector(sShoulder.tan, 5 * k); root.z = side * 5 * k;
        const target = v(pelvisC.x + 26 * k, hipTop + 2.2 * k, side * 12.5 * k);
        const l1 = 29 * k, l2 = 25 * k, d = target.clone().sub(S); let dist = d.length();
        const maxd = l1 + l2 - 1e-4; if (dist > maxd) { d.setLength(maxd); dist = maxd; target.copy(S).add(d); }
        const dir = d.clone().normalize(), a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
        const pole = v(-0.35, -0.6, side * 0.8); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
        const elbow = S.clone().addScaledVector(dir, a).addScaledVector(pole, h);
        const shoulder = cone(root, S, 3.6 * k, 4.6 * k), arm = limb(new T.QuadraticBezierCurve3(elbow.clone().lerp(S, 0.2), elbow, elbow.clone().lerp(target, 0.2)).getPoints(5).reduce((a, p) => (a.splice(a.length - 1, 0, p), a), [S, target]), armProf, k, 3);
        const at = (x, y, z) => target.clone().add(v(x * k, y * k, side * z * k));
        const palm = cone(at(0.5, 0, 0), at(6.5, -0.6, 0), 2.4 * k, 3.5 * k, 0.6), fingers = cone(at(6.5, -0.6, 0), at(12, -1.2, 0), 3.5 * k, 2.2 * k, 0.5);
        const thumb = cone(at(2, -0.3, -2), at(7.5, -1.2, -5), 1.6 * k, 1.2 * k);
        const hand = (x, y, z) => smin(smin(palm(x, y, z), fingers(x, y, z), 1.2 * k), thumb(x, y, z), 1.2 * k);
        arms.push({ shoulder: boxed(shoulder, [root, S], 11 * k), S, d: boxed((x, y, z) => smin(arm(x, y, z), hand(x, y, z), 1.5 * k), [S, elbow, target, at(12, -1, -5), at(12, -1, 3)], 10 * k) });
      }

      // Hợp tất cả thành một khối: nối mượt ở khớp, các phần chỉ chạm nhau thì giữ nét riêng
      const sdf = (x, y, z) => {
        const t = torso(x, y, z);
        let lower = Infinity;
        for (let i = 0; i < 2; i++) lower = Math.min(lower, smin(legs[i](x, y, z), feet[i](x, y, z), 2 * k));
        let body = smin(t, lower, 3.5 * k);
        body = smin(body, upper(x, y, z), 3.5 * k);
        for (const A of arms) body = smin(body, A.shoulder(x, y, z), 6 * k);
        let out = body;
        for (const A of arms) {
          const near = 1 - smooth(5 * k, 13 * k, len3(x - A.S.x, y - A.S.y, z - A.S.z));
          out = Math.min(out, smin(body, A.d(x, y, z), (0.8 + 4.2 * near) * k));
        }
        return out;
      };
      const min = v(Math.min(bottom.p.x, top.p.x) - 14 * k, feetY - 2 * k, -46 * k);
      const max = v(Math.max(pelvisC.x + 75 * k, headC.x + 14 * k), headC.y + 15 * k, 46 * k);
      gridStep.value = 3.2 * k;
      const person = put(new T.Mesh(polygonize(sdf, min, max, 1.25 * k), bodyMaterial));
      person.receiveShadow = false;

      // Đường lưng mảnh + 4 chốt MPU dạng nút dẹt áp sát lưng
      const spineCurve = new T.CatmullRomCurve3(samples.map(s => s.p.clone().addScaledVector(s.n, -(0.35 + 1.3 * smooth(0.78, 0.96, s.t)) * k)));
      const tubeGeo = new T.TubeGeometry(spineCurve, 96, 0.35 * k, 10, false); owned.push(tubeGeo);
      put(new T.Mesh(tubeGeo, lineMaterial), false);
      (posture.points || []).slice(0, 4).forEach(([x, y], index) => {
        const p = v(x / 100, -y / 100, 0);
        let near = samples[0], best = Infinity;
        for (const s of samples) { const dd = s.p.distanceToSquared(p); if (dd < best) { best = dd; near = s; } }
        const angle = Math.atan2(near.n.y, near.n.x);
        const pad = (off, thick, r, mat) => { const m = new T.Mesh(sphereGeo, mat); m.userData.sensor={index,off}; m.position.copy(p).addScaledVector(near.n, -off * k); m.rotation.z = angle; m.scale.set(thick * k, r * k, r * k); put(m, false); };
        pad(0.45 + (near.t > 0.9 ? 0.6 : 0), 0.55, 2.0, rimMaterial);
        pad(0.85 + (near.t > 0.9 ? 0.6 : 0), 0.65, 1.45, sensorMaterial);
      });

      // Trục đứng 0° đi qua điểm thấp nhất của lưng
      const plumbGeo = new T.BufferGeometry().setFromPoints([v(bottom.p.x, feetY, 0), v(bottom.p.x, top.p.y + 26 * k, 0)]); owned.push(plumbGeo);
      plumbMaterial.dashSize = 2.6 * k; plumbMaterial.gapSize = 2 * k; plumbMaterial.needsUpdate = true;
      const plumb = new T.Line(plumbGeo, plumbMaterial); plumb.computeLineDistances(); model.add(plumb);

      // Sàn, ánh sáng, khung nhìn bám theo kích thước thật
      backdrop.position.set(bottom.p.x + 28 * k, feetY - 0.02 * k, 0); backdrop.scale.setScalar(80 * k);
      floorShadow.position.set(backdrop.position.x, feetY + 0.02 * k, 0); floorShadow.scale.setScalar(80 * k);
      frame.k = k; frame.target.set(bottom.p.x + 30 * k, bottom.p.y + 6 * k, 0);
      light.target.position.copy(frame.target); light.target.updateMatrixWorld();
      light.position.copy(frame.target).add(v(80 * k, 150 * k, 120 * k));
      const sc2 = light.shadow.camera; sc2.left = -110 * k; sc2.right = 110 * k; sc2.top = 110 * k; sc2.bottom = -110 * k; sc2.near = 10 * k; sc2.far = 450 * k; sc2.updateProjectionMatrix();
      light.shadow.bias = -0.0003; light.shadow.normalBias = 0.6 * k;
      fill.position.copy(frame.target).add(v(-100 * k, 60 * k, -80 * k));
      positionCamera();
    }

    function down(event) { drag = { x: event.clientX, y: event.clientY }; renderer.domElement.setPointerCapture(event.pointerId); }
    function move(event) { if (!drag) return; azimuth -= (event.clientX - drag.x) * 0.009; elevation = Math.max(-0.25, Math.min(0.8, elevation + (event.clientY - drag.y) * 0.006)); drag = { x: event.clientX, y: event.clientY }; positionCamera(); }
    function up() { drag = null; }
    renderer.domElement.addEventListener('pointerdown', down); renderer.domElement.addEventListener('pointermove', move);
    renderer.domElement.addEventListener('pointerup', up); renderer.domElement.addEventListener('pointercancel', up);
    resize();
    return {
      update,
      reset() { azimuth = defaultAzimuth; elevation = defaultElevation; positionCamera(); },
      destroy() {
        observer.disconnect(); clear();
        renderer.domElement.removeEventListener('pointerdown', down); renderer.domElement.removeEventListener('pointermove', move);
        renderer.domElement.removeEventListener('pointerup', up); renderer.domElement.removeEventListener('pointercancel', up);
        sphereGeo.dispose(); discGeo.dispose(); allMaterials.forEach(item => item.dispose()); light.shadow.dispose();
        renderer.dispose(); renderer.domElement.remove();
      }
    };
  }
  global.createPosture3D = create;
})(window);
