// Кольцевой маршрут по городу: осевая линия, отметки, стрелки на поворотах. Ездить можно и мимо него.
import * as THREE from 'three';
import { clamp, wrapAngle, canvasTexture } from './util.js';
import { ROUTE } from './config.js';

export class Route {
  constructor(scene, city) {
    this.city = city; this.group = new THREE.Group(); scene.add(this.group);
    this.buildPath(); this.buildGates(); this.buildArrows();
  }
  sample(x, z, ref, out) { return this.city.sample(x, z, ref, out); }

  // Ломаная со скруглёнными углами -> точки через равный шаг
  buildPath() {
    const P = ROUTE.points.map(([x, y, r]) => ({ x, z: -y, r })), n = P.length, line = []; this.turns = [];
    for (let i = 0; i < n; i++) {
      const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n];
      const l1 = Math.hypot(b.x - a.x, b.z - a.z), l2 = Math.hypot(c.x - b.x, c.z - b.z), ux = (b.x - a.x) / l1, uz = (b.z - a.z) / l1, vx = (c.x - b.x) / l2, vz = (c.z - b.z) / l2;
      const cr = uz * vx - ux * vz, ang = Math.atan2(cr, ux * vx + uz * vz);
      if (!b.r || Math.abs(ang) < 0.01) { line.push([b.x, b.z]); continue; }
      const t = b.r * Math.tan(Math.abs(ang) / 2), s = Math.sign(ang), ox = b.x - ux * t + uz * s * b.r, oz = b.z - uz * t - ux * s * b.r, m = Math.max(3, Math.ceil(Math.abs(ang) * b.r / 1.5));
      for (let k = 0; k <= m; k++) { const q = Math.atan2(ux, uz) + (ang * k) / m; line.push([ox - Math.cos(q) * s * b.r, oz + Math.sin(q) * s * b.r]); }
      if (Math.abs(ang) > 0.9 && b.r < 40) this.turns.push({ x: b.x, z: b.z, ux, uz, s });
    }
    const cum = [0]; for (let i = 1; i <= line.length; i++) { const a = line[i - 1], b = line[i % line.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const len = cum[line.length], N = this.n = Math.round(len / ROUTE.step);
    this.length = len; this.step = len / N;
    for (const k of ['x', 'y', 'z', 'tx', 'tz']) this[k] = new Float64Array(N);
    for (let i = 0, j = 0; i < N; i++) {
      const s = i * this.step; while (cum[j + 1] < s) j++;
      const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1), a = line[j], b = line[(j + 1) % line.length]; this.x[i] = a[0] + (b[0] - a[0]) * f; this.z[i] = a[1] + (b[1] - a[1]) * f;
    }
    let y = 0; this.holes = 0;
    for (let i = 0; i < N; i++) {
      const a = (i + N - 1) % N, b = (i + 1) % N, l = Math.hypot(this.x[b] - this.x[a], this.z[b] - this.z[a]); this.tx[i] = (this.x[b] - this.x[a]) / l; this.tz[i] = (this.z[b] - this.z[a]) / l;
      const h = this.city.height(this.x[i], this.z[i], y); if (h > -50) y = h; else this.holes++; this.y[i] = y;
    }
    this.checkpoints = []; for (let c = 1; c <= ROUTE.checkpoints; c++) this.checkpoints.push(Math.round((c / ROUTE.checkpoints) * N) % N);
    this.sections = ROUTE.sections.map(([x, y, name]) => ({ idx: this.nearest(x, -y), name })).sort((a, b) => a.idx - b.idx);
  }
  wrap(i) { return ((Math.round(i) % this.n) + this.n) % this.n; }
  point(i, d = 0, up = 0) { i = this.wrap(i); return new THREE.Vector3(this.x[i] + this.tz[i] * d, this.y[i] + up, this.z[i] - this.tx[i] * d); }
  heading(i) { i = this.wrap(i); return Math.atan2(this.tx[i], this.tz[i]); }
  // Ближайшая точка; с hint ищет только рядом с прошлой
  nearest(x, z, hint = -1, y = null) {
    let best = 0, bd = Infinity; const from = hint < 0 ? 0 : hint - 30, to = hint < 0 ? this.n : hint + 30;
    for (let q = from; q < to; q++) { const i = this.wrap(q), d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 + (y === null ? 0 : 9 * (this.y[i] - y) ** 2); if (d < bd) { bd = d; best = i; } }
    this.dist = Math.sqrt(bd); return best;
  }
  sectionAt(i) { let n = this.sections[this.sections.length - 1].name; for (const s of this.sections) if (i >= s.idx) n = s.name; return n; }

  // ---------- Голографические ворота ----------
  buildGates() {
    const bar = new THREE.BoxGeometry(1, 1, 1);
    this.gates = this.checkpoints.map((i, c) => {
      const g = new THREE.Group(), p = this.point(i), mat = new THREE.MeshBasicMaterial({ transparent: true, fog: false, depthWrite: false }), W = 5.6, H = 5.4;
      for (const [x, y, w, h] of [[-W, H / 2, 0.16, H], [W, H / 2, 0.16, H], [0, H, W * 2 + 0.16, 0.16]]) { const m = new THREE.Mesh(bar, mat); m.position.set(x, y, 0); m.scale.set(w, h, 0.16); g.add(m); }
      const t = canvasTexture(1024, 128, (q, w, h) => { q.fillStyle = '#fff'; q.font = 'italic 800 104px "Sofia Sans Extra Condensed", "Arial Narrow", Arial, sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText(i === 0 ? 'СТАРТ · ФИНИШ' : `ОТМЕТКА ${c + 1}`, w / 2, h * 0.54); });
      const tm = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false }), s = new THREE.Mesh(new THREE.PlaneGeometry(8, 1), tm); s.position.set(0, H - 0.75, 0); s.rotation.y = Math.PI; g.add(s);
      g.position.copy(p); g.rotation.y = this.heading(i); this.group.add(g); return { g, mats: [mat, tm] };
    });
  }
  setGate(c, state) {
    const G = this.gates[c]; G.g.visible = state !== 'done';
    for (const m of G.mats) { m.color.set(0xffc21a).multiplyScalar(state === 'next' ? 1.5 : 0.6); m.opacity = state === 'next' ? 1 : 0.45; }
  }
  buildArrows() {
    const tex = canvasTexture(512, 128, (g, w, h) => { g.lineWidth = 24; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#fff'; for (let k = 0; k < 4; k++) { const x = 90 + k * 110; g.beginPath(); g.moveTo(x + 34, 22); g.lineTo(x - 26, h / 2); g.lineTo(x + 34, h - 22); g.stroke(); } });
    this.arrowMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, color: new THREE.Color(2.2, 0.75, 0.1) });
    for (const t of this.turns) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), this.arrowMat); m.position.set(t.x + t.ux * 8, this.y[this.nearest(t.x, t.z)] + 3.4, t.z + t.uz * 8);
      m.rotation.y = Math.atan2(-t.ux, -t.uz); m.scale.x = t.s > 0 ? 1 : -1; this.group.add(m);
    }
  }
  update(t) { const k = 0.65 + 0.35 * Math.sin(t * 6); this.arrowMat.opacity = k; }
}
