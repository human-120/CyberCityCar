// Большая карта: тянуть — двигать, колесо или щипок — масштаб, нажатие — поставить точку.
import { PLACES } from './config.js';
import { clamp } from './util.js';

export class MapView {
  constructor(canvas, city, route, nav) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.city = city; this.route = route; this.nav = nav;
    this.x = 0; this.z = 0; this.zoom = 1; this.pointers = new Map(); this.onPick = null;
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, [e.clientX, e.clientY]); this.moved = this.pointers.size > 1 ? 99 : 0; });
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => { const tap = this.pointers.size === 1 && this.moved < 7; this.pointers.delete(e.pointerId); if (tap) this.onPick?.(...this.toWorld(e.clientX, e.clientY)); });
    canvas.addEventListener('pointercancel', (e) => this.pointers.delete(e.pointerId));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.scaleAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.01 : 0.0022))); }, { passive: false });
  }
  // Свободная от панели часть экрана
  area() { const w = this.cv.clientWidth, h = this.cv.clientHeight, p = document.querySelector('#screen-map .mapPanel').getBoundingClientRect(); return p.width < w * 0.7 ? { x: p.right, y: 0, w: w - p.right, h } : { x: 0, y: 0, w, h: p.top || h }; }
  get k() { const a = this.area(); return (Math.min(a.w, a.h) / (2 * this.city.half)) * 0.97 * this.zoom; }
  toScreen(x, z) { const a = this.area(), k = this.k; return [a.x + a.w / 2 + (x - this.x) * k, a.y + a.h / 2 + (z - this.z) * k]; }
  toWorld(sx, sy) { const a = this.area(), k = this.k; return [(sx - a.x - a.w / 2) / k + this.x, (sy - a.y - a.h / 2) / k + this.z]; }
  limit() { const m = this.city.half * (1 - 0.8 / Math.max(1, this.zoom)); this.x = clamp(this.x, -m, m); this.z = clamp(this.z, -m, m); if (this.zoom <= 1.001) this.x = this.z = 0; }
  scaleAt(sx, sy, f) { const [wx, wz] = this.toWorld(sx, sy); this.zoom = clamp(this.zoom * f, 1, 9); const [nx, nz] = this.toWorld(sx, sy); this.x += wx - nx; this.z += wz - nz; this.limit(); }
  step(f) { const a = this.area(); this.scaleAt(a.x + a.w / 2, a.y + a.h / 2, f); }
  center(x, z, zoom = this.zoom) { this.zoom = zoom; this.x = x; this.z = z; this.limit(); }

  move(e) {
    const p = this.pointers.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (this.pointers.size === 1) { this.moved += Math.hypot(dx, dy); if (this.moved >= 7) { this.x -= dx / this.k; this.z -= dy / this.k; this.limit(); } p[0] = e.clientX; p[1] = e.clientY; }
    else { const o = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(p[0] - o[0], p[1] - o[1]); p[0] = e.clientX; p[1] = e.clientY; this.scaleAt((p[0] + o[0]) / 2, (p[1] + o[1]) / 2, Math.hypot(p[0] - o[0], p[1] - o[1]) / Math.max(1, d0)); }
  }

  draw(car, time) {
    const { cv, g, city } = this, r = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = '#0a0812'; g.fillRect(0, 0, w, h);
    const [x0, y0] = this.toScreen(-city.half, -city.half), S = 2 * city.half * this.k; g.imageSmoothingQuality = 'high'; g.drawImage(city.map, x0, y0, S, S);
    const line = (pts, col, lw) => { g.beginPath(); for (const p of pts) g.lineTo(...this.toScreen(p.x, p.z)); g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = g.lineCap = 'round'; g.stroke(); };
    if (!this.nav.path) { const R = this.route, pts = []; for (let i = 0; i <= R.n; i += 3) pts.push({ x: R.x[i % R.n], z: R.z[i % R.n] }); line(pts, 'rgba(255,194,26,.75)', 3); }
    // Названия: при мелком масштабе — без наложений
    const fs = clamp(12 + this.zoom * 1.6, 13, 20); g.font = `700 ${fs}px "Sofia Sans", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; const used = [];
    for (const [px, py, name] of PLACES) {
      const [sx, sy] = this.toScreen(px, -py), tw = g.measureText(name).width / 2 + 5; if (used.some((u) => Math.abs(u[0] - sx) < u[2] + tw && Math.abs(u[1] - sy) < fs + 3)) continue;
      used.push([sx, sy, tw]); g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = name === 'Река' ? 'rgba(9,40,96,.9)' : 'rgba(10,8,18,.88)'; g.strokeText(name, sx, sy); g.fillStyle = name === 'Река' ? '#d8e9ff' : '#fff'; g.fillText(name, sx, sy);
    }
    if (this.nav.path) { const pts = [{ x: car.x, z: car.z }, ...this.nav.path.filter((p) => p.s > this.nav.at)]; line(pts, '#06130d', 10); line(pts, '#35e08a', 6); }
    if (this.nav.dest) { const [sx, sy] = this.toScreen(this.nav.dest.x, this.nav.dest.z), b = Math.abs(Math.sin(time * 3)) * 5; g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.ellipse(sx, sy, 8, 4, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(sx, sy - b); g.bezierCurveTo(sx - 4, sy - 13 - b, sx - 14, sy - 17 - b, sx - 14, sy - 29 - b); g.arc(sx, sy - 29 - b, 14, Math.PI, 0); g.bezierCurveTo(sx + 14, sy - 17 - b, sx + 4, sy - 13 - b, sx, sy - b); g.fillStyle = '#e23a2c'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke(); g.beginPath(); g.arc(sx, sy - 29 - b, 5, 0, 7); g.fillStyle = '#fff'; g.fill(); }
    const [cx, cy] = this.toScreen(car.x, car.z), pulse = (time * 0.7) % 1; g.beginPath(); g.arc(cx, cy, 14 + pulse * 20, 0, 7); g.strokeStyle = `rgba(255,255,255,${0.6 * (1 - pulse)})`; g.lineWidth = 2; g.stroke();
    g.save(); g.translate(cx, cy); g.rotate(Math.PI - car.yaw); g.beginPath(); g.moveTo(0, -15); g.lineTo(11, 11); g.lineTo(0, 5); g.lineTo(-11, 11); g.closePath(); g.fillStyle = '#fff'; g.strokeStyle = '#e23a2c'; g.lineWidth = 3.5; g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore();
  }
}
