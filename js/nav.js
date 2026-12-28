// Навигатор: граф улиц и эстакады, путь до точки, стрелки на дороге и подсказки поворотов.
import * as THREE from 'three';
import { STREETS } from './config.js';
import { clamp, wrapAngle, canvasTexture } from './util.js';

const ARROWS = 14, ARRIVE = 11;

export class Nav {
  constructor(scene, city) {
    this.city = city; this.edges = []; this.nodes = []; this.path = null; this.dest = null;
    this.readClasses(); this.buildGraph(); this.buildMarkers(scene);
  }

  // ---------- Что находится в точке карты ----------
  readClasses() {
    const im = this.city.classImage, c = document.createElement('canvas'); this.cw = c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; this.cls = new Uint8Array(c.width * c.height).map((_, i) => Math.round((d[i * 4] / 255) * 5));
  }
  // 0 за городом, 1 дорога, 2 тротуар, 3 вода, 4 здание, 5 эстакада
  classAt(x, z) {
    const h = this.city.half, i = Math.floor(((x + h) / (2 * h)) * this.cw), j = Math.floor(((z + h) / (2 * h)) * this.cw);
    return i < 0 || j < 0 || i >= this.cw || j >= this.cw ? 0 : this.cls[j * this.cw + i];
  }

  // ---------- Граф ----------
  node(x, z, y = 0) {
    for (const n of this.nodes) if (Math.abs(n.x - x) < 0.5 && Math.abs(n.z - z) < 0.5 && Math.abs(n.y - y) < 2) return n;
    const n = { x, z, y, out: [] }; this.nodes.push(n); return n;
  }
  link(a, b, { cost = 1, oneWay = false, tag = '' } = {}) {
    const len = Math.hypot(b.x - a.x, b.z - a.z); if (len < 0.5) return;
    const mk = (p, q) => { const e = { a: p, b: q, len, w: len * cost, dir: Math.atan2(q.x - p.x, q.z - p.z), tag, i: this.edges.length }; this.edges.push(e); p.out.push(e); return e; };
    const e = mk(a, b); if (!oneWay) { const r = mk(b, a); e.rev = r; r.rev = e; }
  }
  // По улице можно проехать: асфальт под колёсами и свободна хотя бы одна сторона
  passable(x0, z0, x1, z1) {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 5), nx = (z1 - z0) / L, nz = -(x1 - x0) / L;
    for (let k = 0; k <= n; k++) {
      const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n;
      if (this.city.height(x, z, 0.3) < -50 || this.city.kind !== 0) return false;
      if ([4.5, -4.5].every((d) => this.city.touch(x + nx * d, z + nz * d, 1.1, 0))) return false;
    }
    return true;
  }
  buildGraph() {
    const { xs, ys, corner: C, cornerR: R, highway: H, ramps } = STREETS, E = xs[xs.length - 1];
    const join = ([gx, gy, tx, ty]) => { const l = Math.hypot(gx - tx, gy - ty); return [gx + ((gx - tx) / l) * 45, gy + ((gy - ty) / l) * 45, gy === ty]; };
    const street = (line, ax) => {
      const cross = ax === 'x' ? xs : ys, stops = new Set(cross), ring = Math.abs(line) === E;
      if (ring) { stops.delete(E); stops.delete(-E); stops.add(C); stops.add(-C); }
      for (const r of ramps) { const [jx, jy, hor] = join(r); if (hor === (ax === 'x') && Math.abs((hor ? r[1] : r[0]) - line) < 16) stops.add(hor ? jx : jy); }   // съезд стыкуется с улицей плавно
      const s = [...stops].sort((a, b) => a - b);
      for (let k = 0; k < s.length - 1; k++) {
        const [x0, y0, x1, y1] = ax === 'x' ? [s[k], line, s[k + 1], line] : [line, s[k], line, s[k + 1]];
        if (this.passable(x0, -y0, x1, -y1)) this.link(this.node(x0, -y0), this.node(x1, -y1));
      }
    };
    for (const y of ys) street(y, 'x');
    for (const x of xs) street(x, 'y');
    for (const sx of [1, -1]) for (const sy of [1, -1]) {      // углы внешнего кольца
      let p = null; for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI / 2, n = this.node(sx * (C + Math.cos(a) * R), -sy * (C + Math.sin(a) * R)); if (p) this.link(p, n); p = n; }
    }
    // Эстакада: петля с узлами через 15 м
    const pts = [], add = (x, y) => pts.push([x, y]), r = H.r;
    const side = (x0, y0, x1, y1) => { const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 15); for (let k = 0; k < n; k++) add(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n); };
    const arc = (cx, cy, a0) => { for (let k = 0; k < 7; k++) { const a = a0 + (k / 7) * Math.PI / 2; add(cx + r * Math.cos(a), cy + r * Math.sin(a)); } };
    side(H.x0 + r, H.y0, H.x1 - r, H.y0); arc(H.x1 - r, H.y0 + r, -Math.PI / 2); side(H.x1, H.y0 + r, H.x1, H.y1 - r); arc(H.x1 - r, H.y1 - r, 0);
    side(H.x1 - r, H.y1, H.x0 + r, H.y1); arc(H.x0 + r, H.y1 - r, Math.PI / 2); side(H.x0, H.y1 - r, H.x0, H.y0 + r); arc(H.x0 + r, H.y0 + r, Math.PI);
    const deck = pts.map(([x, y]) => this.node(x, -y, 10));
    deck.forEach((n, i) => this.link(n, deck[(i + 1) % deck.length], { cost: 0.8, tag: 'deck' }));
    for (const ramp of ramps) {
      const [gx, gy, tx, ty, mx, my, up] = ramp, [jx, jy] = join(ramp);
      const g = this.node(gx, -gy, 0), t = this.node(tx, -ty, 10), hor = gy === ty, line = hor ? ys.reduce((a, b) => (Math.abs(b - gy) < Math.abs(a - gy) ? b : a)) : xs.reduce((a, b) => (Math.abs(b - gx) < Math.abs(a - gx) ? b : a));
      const s = hor ? this.node(jx, -line, 0) : this.node(line, -jy, 0), d = deck.reduce((a, b) => (Math.hypot(b.x - mx, b.z + my) < Math.hypot(a.x - mx, a.z + my) ? b : a));
      const go = (a, b, tag) => (up ? this.link(a, b, { oneWay: true, tag }) : this.link(b, a, { oneWay: true, tag }));
      go(s, g, 'ramp'); go(g, t, 'ramp'); go(t, d, 'ramp');
    }
  }

  // Ближайшая дорога к точке; y — желаемый уровень
  project(x, z, y = 0) {
    let best = null;
    for (const e of this.edges) {
      if (e.rev && e.rev.i < e.i) continue;
      const dx = e.b.x - e.a.x, dz = e.b.z - e.a.z, t = clamp(((x - e.a.x) * dx + (z - e.a.z) * dz) / (e.len * e.len), 0, 1), px = e.a.x + dx * t, pz = e.a.z + dz * t, py = e.a.y + (e.b.y - e.a.y) * t;
      const d = Math.hypot(x - px, z - pz) + Math.abs(y - py) * 12; if (!best || d < best.d) best = { d, e, t, x: px, z: pz, y: py };
    }
    return best;
  }

  // Дейкстра по отрезкам улиц: повороты чуть дороже, разворот — намного
  find(from, to) {
    const A = this.project(from.x, from.z, from.y), B = to.snap, cost = new Float64Array(this.edges.length).fill(Infinity), prev = new Int32Array(this.edges.length).fill(-1), done = new Uint8Array(this.edges.length);
    const P = (p) => ({ x: p.x, z: p.z, y: p.y }), turn = (a, b) => { const t = Math.abs(wrapAngle(b - a)); return t > 2.4 ? 260 : t > 0.6 ? 18 : 0; };
    const isB = (e) => e === B.e || e === B.e.rev, tail = (e) => (e === B.e ? B.t : 1 - B.t) * e.len;
    let best = Infinity, end = -1, direct = false; const seeds = [A.e, A.e.rev].filter(Boolean);
    for (const e of seeds) {
      const t = e === A.e ? A.t : 1 - A.t, start = turn(from.yaw, e.dir) * 0.5;
      cost[e.i] = start + e.w * (1 - t);
      if (isB(e)) { const q = tail(e) - t * e.len; if (q >= -0.5 && start + q < best) { best = start + q; direct = true; end = e.i; } }
    }
    for (;;) {
      let i = -1, c = best; for (let k = 0; k < cost.length; k++) if (!done[k] && cost[k] < c) { c = cost[k]; i = k; }
      if (i < 0) break; done[i] = 1; const e = this.edges[i];
      for (const f of e.b.out) {
        const s = c + turn(e.dir, f.dir);
        if (isB(f)) { const q = s + tail(f); if (q < best) { best = q; end = i; direct = false; } }
        if (s + f.w < cost[f.i]) { cost[f.i] = s + f.w; prev[f.i] = i; }
      }
    }
    if (end < 0) return null;
    const pts = [P(B)]; if (!direct) for (let i = end; i >= 0; i = prev[i]) pts.push({ ...P(this.edges[i].b), tag: this.edges[i].tag });
    pts.push(P(A)); pts.reverse();
    if (Math.hypot(to.x - B.x, to.z - B.z) > 9) pts.push({ x: to.x, z: to.z, y: 0 });
    const out = pts.filter((p, i) => !i || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.5);
    let s = 0; out.forEach((p, i) => { if (i) s += Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z); p.s = s; }); return out;
  }

  // Поставить точку. Возвращает пояснение для карты
  set(x, z, car) {
    const h = this.city.half - 20; x = clamp(x, -h, h); z = clamp(z, -h, h);
    const c = this.classAt(x, z), y = this.city.height(x, z, 0.4), free = (c === 1 || c === 2) && y > -1 && !this.city.touch(x, z, 2.4, y), snap = this.project(x, z, 0);
    this.dest = free ? { x, z, y, snap } : { x: snap.x, z: snap.z, y: 0, snap };
    // На осевой проспекта стоят опоры эстакады: сдвигаемся на полосу
    if (!free && this.city.touch(this.dest.x, this.dest.z, 2.2, 0)) { const e = snap.e; this.dest.x -= Math.cos(e.dir) * 4.5; this.dest.z += Math.sin(e.dir) * 4.5; }
    this.reroute(car); this.arrived = false;
    return free ? '' : c === 3 ? 'Там река. Точка — на ближайшей дороге.' : c === 4 ? 'Там здание. Точка — на ближайшей дороге.' : '';
  }
  clear() { this.dest = this.path = null; this.group.visible = false; }
  reroute(car) { this.path = this.find({ x: car.x, z: car.z, y: car.y, yaw: car.yaw }, this.dest); this.at = 0; this.lostT = 0; this.group.visible = !!this.path; this.beacon.position.set(this.dest.x, this.dest.y, this.dest.z); this.track(car); }

  pointAt(s) {
    const P = this.path; let i = 1; while (i < P.length - 1 && P[i].s < s) i++;
    const a = P[i - 1], b = P[i], t = clamp((s - a.s) / (b.s - a.s || 1), 0, 1); return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, dir: Math.atan2(b.x - a.x, b.z - a.z), i };
  }
  // Где машина на пути
  track(car) {
    const P = this.path; let bd = Infinity, bs = this.at;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i]; if (b.s < this.at - 25 || a.s > this.at + 160) continue;
      const L = b.s - a.s, t = clamp(((car.x - a.x) * (b.x - a.x) + (car.z - a.z) * (b.z - a.z)) / (L * L || 1), 0, 1), d = Math.hypot(car.x - a.x - (b.x - a.x) * t, car.z - a.z - (b.z - a.z) * t) + Math.abs(car.y - a.y - (b.y - a.y) * t) * 3;
      if (d < bd) { bd = d; bs = a.s + L * t; }
    }
    this.at = bs; this.off = bd; this.left = P[P.length - 1].s - bs;
  }

  // Следующее действие: { icon, text, dist }
  hint(car) {
    const P = this.path, d0 = this.pointAt(this.at + 3).dir;
    if (Math.abs(wrapAngle(d0 - car.yaw)) > 2.2) return { icon: 'back', text: 'Развернитесь', dist: 0 };
    for (let i = 1; i < P.length - 1; i++) {
      if (P[i].s < this.at + 2) continue;
      const a = this.pointAt(P[i].s - 12).dir, b = this.pointAt(Math.min(P[i].s + 14, P[P.length - 1].s)).dir, t = wrapAngle(b - a), dist = P[i].s - this.at, up = P[i + 1].y - P[i].y;
      if (Math.abs(up) > 4) return up > 0 ? { icon: 'up', text: 'На эстакаду', dist } : { icon: 'down', text: 'С эстакады', dist };
      if (Math.abs(t) > 0.75 && P[i].y < 5) return { icon: t > 0 ? 'left' : 'right', text: t > 0 ? 'Налево' : 'Направо', dist };
    }
    return { icon: 'flag', text: 'Прямо до точки', dist: this.left };
  }

  // Каждый кадр заезда; true — приехали
  update(car, dt, time) {
    if (!this.path) return false;
    this.track(car);
    if (Math.hypot(car.x - this.dest.x, car.z - this.dest.z) < ARRIVE && Math.abs(car.y - this.dest.y) < 4) { this.clear(); return true; }
    this.lostT = this.off > 30 ? this.lostT + dt : 0;
    if (this.lostT > 0.7) this.reroute(car);
    // Стрелки едут по дороге перед машиной, по правой полосе
    const gap = 9, first = Math.ceil((this.at + 7) / gap) * gap; const total = this.path[this.path.length - 1].s;
    for (let k = 0; k < ARROWS; k++) {
      const s = first + k * gap, p = this.pointAt(s), show = s < total - 4, side = p.y > 5 || p.i < 2 ? 3.4 : 3.2, x = p.x - Math.cos(p.dir) * side, z = p.z + Math.sin(p.dir) * side;
      const h = show ? this.city.height(x, z, p.y + 1.5) : -100, ah = h > -50 ? this.city.height(x + Math.sin(p.dir), z + Math.cos(p.dir), h + 0.5) : h, pitch = ah > -50 ? Math.atan(clamp(ah - h, -0.2, 0.2)) : 0;
      this.e.set(-pitch, p.dir, 0); this.q.setFromEuler(this.e); this.v.set(x, h + 0.07, z); const f = h > -50 ? 1 : 0.0001; this.m.compose(this.v, this.q, this.sv.set(f, f, f)); this.arrows.setMatrixAt(k, this.m);
    }
    this.arrows.instanceMatrix.needsUpdate = true; this.arrows.material.opacity = 0.7 + 0.3 * Math.sin(time * 5);
    this.ring.scale.setScalar(1 + 0.12 * Math.sin(time * 4)); return false;
  }

  buildMarkers(scene) {
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    const tex = canvasTexture(128, 128, (g) => { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(64, 14); g.lineTo(112, 78); g.lineTo(112, 112); g.lineTo(64, 60); g.lineTo(16, 112); g.lineTo(16, 78); g.closePath(); g.fill(); });
    const geo = new THREE.PlaneGeometry(2, 2); geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI);
    this.arrows = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.06, 1.25, 0.42), transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), ARROWS);
    this.arrows.frustumCulled = false; this.arrows.renderOrder = 2; this.group.add(this.arrows);
    this.beacon = new THREE.Group(); this.group.add(this.beacon);
    const beam = canvasTexture(4, 128, (g, w, h) => { const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, 'rgba(255,255,255,0)'); l.addColorStop(1, 'rgba(255,255,255,.9)'); g.fillStyle = l; g.fillRect(0, 0, w, h); });
    const c = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 90, 24, 1, true), new THREE.MeshBasicMaterial({ map: beam, color: new THREE.Color(0.05, 0.85, 0.32), transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide, fog: false })); c.position.y = 45; c.renderOrder = 4;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(4.2, 5, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.06, 1.4, 0.5), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false })); this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.12; this.beacon.add(c, this.ring);
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.sv = new THREE.Vector3(); this.e = new THREE.Euler(0, 0, 0, 'YXZ');
  }
}

export const meters = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1).replace('.', ',')} км` : `${Math.max(0, Math.round(d / 10) * 10)} м`);
