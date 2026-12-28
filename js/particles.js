// Дым, пыль, искры (один draw call) и следы шин.
import * as THREE from 'three';

const MAX = 600;

export class Particles {
  constructor(scene) {
    this.limit = MAX; this.head = 0;
    this.p = Array.from({ length: MAX }, () => ({ life: 0 }));
    const g = this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 3); this.col = new Float32Array(MAX * 4); this.size = new Float32Array(MAX);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { scale: { value: 500 }, lit: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: `attribute vec4 tint; attribute float size; varying vec4 vTint; uniform float scale;
        void main(){ vTint = tint; vec4 mv = modelViewMatrix * vec4(position,1.0);
          vTint.a *= smoothstep(0.6, 2.2, -mv.z);
          gl_PointSize = min(size * scale / max(-mv.z, 0.1), 700.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec4 vTint; uniform vec3 lit;
        void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (r > 1.0) discard;
          float a = pow(1.0 - r, 1.3); vec3 c = vTint.rgb * (vTint.r > 1.5 ? vec3(1.0) : lit) * (1.0 - q.y * 0.35);
          gl_FragColor = vec4(c, a * vTint.a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 5;
    scene.add(this.points);

    // Следы шин: кольцевой буфер четырёхугольников
    const N = this.skidN = 1400;
    this.sPos = new Float32Array(N * 12); this.sCol = new Float32Array(N * 16);
    const idx = [];
    for (let i = 0; i < N; i++) { const a = i * 4; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const sg = this.sGeo = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('color', new THREE.BufferAttribute(this.sCol, 4).setUsage(THREE.DynamicDrawUsage));
    sg.setIndex(idx);
    const sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    sm.frustumCulled = false; sm.renderOrder = 1; scene.add(sm);
    this.sHead = 0; this.last = [null, null, null, null];
    this.acc = 0;
  }

  setQuality(q) { this.limit = q.particles; if (this.head >= this.limit) this.head = 0; for (let i = this.limit; i < MAX; i++) this.p[i].life = 0; }

  emit(x, y, z, vx, vy, vz, o) {
    const p = this.p[this.head]; this.head = (this.head + 1) % this.limit;
    Object.assign(p, { x, y, z, vx, vy, vz, life: o.life, max: o.life, s0: o.s0, s1: o.s1, r: o.r, g: o.g, b: o.b, a: o.a, grav: o.grav || 0, drag: o.drag ?? 1.4 });
  }

  spark(x, y, z, vx, vz, n) {
    for (let i = 0; i < n; i++) {
      this.emit(x, y, z, vx * 0.6 + (Math.random() - 0.5) * 7, 1 + Math.random() * 4, vz * 0.6 + (Math.random() - 0.5) * 7,
        { life: 0.25 + Math.random() * 0.4, s0: 0.09, s1: 0.03, r: 5, g: 2.4, b: 0.5, a: 1, grav: -12, drag: 0.4 });
    }
  }

  // Дым и следы от колёс машины
  fromCar(car, dt) {
    const rate = this.limit / 7;
    this.acc += dt * rate;
    const n = Math.floor(this.acc); this.acc -= n;
    const hw = 0.13;
    car.wheels.forEach((w, i) => {
      const slip = i < 2 ? car.slipF : car.slipR, grass = w.s.surface === 'grass';
      const y = w.h + w.bump;
      if (!car.airborne) {
        const jitter = () => (Math.random() - 0.5);
        if (!grass && slip > 0.38) {
          for (let k = 0; k < n; k++) {
            if (Math.random() > slip * (i < 2 ? 0.35 : 1)) continue;
            const t = 0.78 + Math.random() * 0.16;
            this.emit(w.x + jitter() * 0.3, y + 0.12, w.z + jitter() * 0.3, car.vx * 0.22 + jitter() * 1.5, 0.5 + Math.random() * 0.9, car.vz * 0.22 + jitter() * 1.5,
              { life: 0.9 + Math.random() * 0.9, s0: 0.5, s1: 2.6 + Math.random() * 1.5, r: t, g: t, b: t * 1.02, a: 0.3 + 0.2 * slip });
          }
        } else if (grass && car.speed > 5) {
          for (let k = 0; k < n; k++) {
            if (Math.random() > 0.55) continue;
            this.emit(w.x + jitter() * 0.3, y + 0.1, w.z + jitter() * 0.3, car.vx * 0.3 + jitter() * 2, 0.8 + Math.random() * 1.4, car.vz * 0.3 + jitter() * 2,
              { life: 0.6 + Math.random() * 0.7, s0: 0.35, s1: 1.8, r: 0.33, g: 0.27, b: 0.16, a: 0.3, grav: -0.8 });
          }
        }
      }
      // Следы
      const on = !car.airborne && slip > 0.3 && !grass, prev = this.last[i];
      if (on) {
        if (!prev || Math.hypot(prev.x - w.x, prev.z - w.z) > 0.45) {
          const cur = { x: w.x, y: w.h + 0.016, z: w.z, a: Math.min(0.62, slip * 0.7) };
          if (prev && Math.hypot(prev.x - w.x, prev.z - w.z) < 4) {
            const dx = cur.x - prev.x, dz = cur.z - prev.z, l = Math.hypot(dx, dz), nx = (dz / l) * hw, nz = (-dx / l) * hw;
            if (prev.nx === undefined) { prev.nx = nx; prev.nz = nz; }
            cur.nx = nx; cur.nz = nz;
            const o = this.sHead * 12, c = this.sHead * 16;
            this.sPos.set([prev.x + prev.nx, prev.y, prev.z + prev.nz, prev.x - prev.nx, prev.y, prev.z - prev.nz, cur.x + nx, cur.y, cur.z + nz, cur.x - nx, cur.y, cur.z - nz], o);
            for (let k = 0; k < 4; k++) this.sCol.set([0.012, 0.012, 0.014, k < 2 ? prev.a : cur.a], c + k * 4);
            this.sHead = (this.sHead + 1) % this.skidN;
            this.sGeo.attributes.position.needsUpdate = this.sGeo.attributes.color.needsUpdate = true;
          }
          this.last[i] = cur;
        }
      } else this.last[i] = null;
    });
  }

  clear() {
    for (const p of this.p) p.life = 0;
    this.sCol.fill(0); this.sGeo.attributes.color.needsUpdate = true; this.last = [null, null, null, null];
  }

  update(dt, camera, height, pixelRatio) {
    this.mat.uniforms.scale.value = (height * pixelRatio) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (let i = 0; i < MAX; i++) {
      const p = this.p[i];
      if (p.life <= 0) { this.size[i] = 0; this.col[i * 4 + 3] = 0; continue; }
      p.life -= dt;
      const t = 1 - Math.max(0, p.life) / p.max, d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vz *= d; p.vy = p.vy * d + p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.col.set([p.r, p.g, p.b, p.a * (1 - t) * Math.min(1, t * 12 + 0.2)], i * 4);
      this.size[i] = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
    }
    for (const k of ['position', 'tint', 'size']) this.geo.attributes[k].needsUpdate = true;
  }
}
