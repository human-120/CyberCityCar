// Виды приборов. Четыре рисуются сверху по центру экрана, пятый — круглый тахометр в углу (обычная разметка HUD).
// Одни и те же функции рисуют и приборы в заезде, и превью в настройках.
import { clamp } from './util.js';

export const DASHES = {
  strip: { name: 'Лента', place: 'сверху по центру' },
  arc: { name: 'Дуга', place: 'сверху по центру' },
  neon: { name: 'Неон', place: 'сверху по центру' },
  retro: { name: 'Стрелки', place: 'сверху по центру' },
  corner: { name: 'Угловой', place: 'справа внизу' },
};
const W = 480, H = 150, PI = Math.PI;
const INK = '#14181c', PAPER = '#f2f1ec', RED = '#e23a2c', YELLOW = '#ffc21a', GREEN = '#35d07a', CYAN = '#46d7ff';
const COND = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';

const text = (g, s, x, y, size, color = PAPER, align = 'center', style = 'italic 800') => {
  g.font = `${style} ${size}px ${COND}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(s, x, y + size * 0.05);
};
const gearColor = (d) => (d.gear === 'R' ? '#ff6355' : d.gear === 'N' ? YELLOW : d.shift ? '#ff6355' : PAPER);
const fill = (d) => (d.ev ? (d.regen ? GREEN : CYAN) : d.shift ? RED : PAPER);

// Лента: ряд огней, как на руле гоночной машины, под ним скорость, передача и обороты
function strip(g, d) {
  g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W - 34, 104); g.quadraticCurveTo(W - 38, 114, W - 52, 114); g.lineTo(52, 114); g.quadraticCurveTo(38, 114, 34, 104); g.closePath();
  g.fillStyle = 'rgba(20,24,28,.84)'; g.fill();
  const n = 24, w = 14.2;
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n, on = f < d.k, c = d.ev ? fill(d) : f > d.red - 0.02 ? RED : f > d.red - 0.17 ? YELLOW : PAPER;
    g.fillStyle = on ? c : 'rgba(242,241,236,.16)'; g.fillRect(W / 2 - (n * w) / 2 + i * w + 1.5, 10, w - 3, on && f > d.red - 0.02 ? 13 : 10);
  }
  text(g, d.speed, 176, 60, 56, PAPER, 'right', '800'); text(g, 'км/ч', 178, 92, 17, '#c6cdcf', 'right', '700');
  text(g, d.gear, W / 2, 63, 78, gearColor(d));
  text(g, d.ev ? `${Math.round(d.k * 100)}` : (d.rpm / 1000).toFixed(1).replace('.', ','), 304, 60, 40, PAPER, 'left', '800');
  text(g, d.ev ? '% мощности' : 'тыс. об/мин', 304, 92, 17, '#c6cdcf', 'left', '700');
  ladder(g, d, W / 2, 132);
}
// Строка всех передач с подсвеченной текущей
function ladder(g, d, cx, y, step = 27) {
  const x0 = cx - ((d.gears.length - 1) * step) / 2;
  g.fillStyle = 'rgba(20,24,28,.84)'; g.beginPath(); g.roundRect(x0 - step / 2 - 4, y - 13, d.gears.length * step + 8, 26, 6); g.fill();
  d.gears.forEach((q, i) => {
    const on = q === d.gear, x = x0 + i * step;
    if (on) { g.fillStyle = q === 'R' ? RED : q === 'N' ? YELLOW : PAPER; g.beginPath(); g.roundRect(x - 12, y - 11, 24, 22, 4); g.fill(); }
    text(g, q, x, y, 19, on ? (q === 'R' ? PAPER : INK) : 'rgba(242,241,236,.66)', 'center', '700');
  });
}

// Дуга: шкала оборотов свисает с верхнего края, внутри неё передача и скорость
function arc(g, d) {
  const cx = W / 2, cy = -92, r = 212, a0 = 0.79 * PI, a1 = 0.21 * PI, at = (f) => a0 + (a1 - a0) * f;
  g.beginPath(); g.arc(cx, cy, r + 17, 0.13 * PI, 0.87 * PI); g.closePath(); g.save(); g.clip();
  const bg = g.createRadialGradient(cx, cy, 60, cx, cy, r + 17); bg.addColorStop(0, 'rgba(20,24,28,.5)'); bg.addColorStop(1, 'rgba(20,24,28,.86)'); g.fillStyle = bg; g.fillRect(0, 0, W, H); g.restore();
  const band = (f0, f1, c, w) => { g.beginPath(); g.arc(cx, cy, r, at(f0), at(f1), true); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
  band(0, 1, 'rgba(242,241,236,.2)', 12); if (!d.ev) band(d.red, 1, 'rgba(226,58,44,.75)', 12);
  if (d.k > 0.005) band(0, d.k, fill(d), 12);
  const marks = d.ev ? 5 : Math.floor(d.max / 1000);
  for (let i = 0; i <= marks; i++) { const f = d.ev ? i / 5 : (i * 1000) / d.max, a = at(f); text(g, String(d.ev ? i * 20 : i), cx + Math.cos(a) * (r - 21), cy + Math.sin(a) * (r - 21), 16, PAPER, 'center', '700'); }
  const a = at(d.k), p = (rr, da = 0) => [cx + Math.cos(a + da) * rr, cy + Math.sin(a + da) * rr];
  g.beginPath(); g.moveTo(...p(r - 11)); g.lineTo(...p(r + 13, 0.03)); g.lineTo(...p(r + 13, -0.03)); g.closePath(); g.fillStyle = YELLOW; g.fill();
  const i = d.gears.indexOf(d.gear);
  if (d.gears[i - 1]) text(g, d.gears[i - 1], cx - 54, 29, 28, 'rgba(242,241,236,.42)'); if (d.gears[i + 1]) text(g, d.gears[i + 1], cx + 54, 29, 28, 'rgba(242,241,236,.42)');
  text(g, d.gear, cx, 27, 52, gearColor(d)); text(g, d.speed, cx + 8, 68, 36, PAPER, 'right', '800'); text(g, 'км/ч', cx + 14, 72, 17, '#c6cdcf', 'left', '700');
}

// Неон: передача в светящемся шестиграннике, обороты расходятся крыльями в обе стороны
function neon(g, d) {
  const cx = W / 2, cy = 56, mix = (f) => (d.ev ? (d.regen ? GREEN : CYAN) : f > d.red - 0.03 ? '#ff3b4e' : `hsl(${190 + f * 135} 100% ${62 - f * 4}%)`), n = 15;
  const hex = (r) => { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(cx + Math.cos((i * PI) / 3) * r, cy + Math.sin((i * PI) / 3) * r); g.closePath(); };
  g.fillStyle = 'rgba(10,9,20,.72)'; g.beginPath(); g.moveTo(22, 16); g.lineTo(W - 22, 16); g.lineTo(W - 62, 96); g.lineTo(cx + 84, 96); g.lineTo(cx + 62, 146); g.lineTo(cx - 62, 146); g.lineTo(cx - 84, 96); g.lineTo(62, 96); g.closePath(); g.fill();
  for (const side of [1, -1]) for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n, x = cx + side * (62 + i * 10), h = 14 + i * 2.6, on = f < d.k; g.save();
    if (on) { g.shadowColor = mix(f); g.shadowBlur = 9; } g.fillStyle = on ? mix(f) : 'rgba(170,180,230,.17)';
    g.beginPath(); g.moveTo(x, cy - h / 2); g.lineTo(x + side * 6, cy - h / 2 - 2); g.lineTo(x + side * 1, cy + h / 2 + 2); g.lineTo(x - side * 5, cy + h / 2); g.closePath(); g.fill(); g.restore();
  }
  const c = d.shift ? '#ff3b4e' : d.gear === 'R' ? '#ff6355' : d.gear === 'N' ? YELLOW : '#4fe3ff';
  g.save(); g.shadowColor = c; g.shadowBlur = 16; hex(47); g.fillStyle = 'rgba(12,11,26,.95)'; g.fill(); g.lineWidth = 3; g.strokeStyle = c; g.stroke(); text(g, d.gear, cx - 2, cy + 1, 68, '#fff'); g.restore();
  text(g, d.speed, cx, 124, 42, '#fff', 'center', '800'); text(g, 'км/ч', cx + 34, 128, 16, '#c9cfee', 'left', '700');
}

// Стрелки: тахометр и спидометр в духе классических машин, между ними барабан передач
function retro(g, d) {
  const face = (cx, k, marks, label, red) => {
    const cy = 74, r = 68, a0 = 0.75 * PI, sw = 1.5 * PI;
    g.beginPath(); g.arc(cx, cy, r + 5, 0, 7); g.fillStyle = '#2a2622'; g.fill(); g.beginPath(); g.arc(cx, cy, r + 2, 0, 7); g.strokeStyle = '#b9b2a4'; g.lineWidth = 2.5; g.stroke();
    g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = '#e8dfca'; g.fill();
    if (red < 1) { g.beginPath(); g.arc(cx, cy, r - 5, a0 + sw * red, a0 + sw); g.strokeStyle = '#c42a1e'; g.lineWidth = 6; g.stroke(); }
    for (const [f, t, big] of marks) {
      const a = a0 + sw * f, c = Math.cos(a), s = Math.sin(a);
      g.beginPath(); g.moveTo(cx + c * (r - 3), cy + s * (r - 3)); g.lineTo(cx + c * (r - (big ? 12 : 8)), cy + s * (r - (big ? 12 : 8))); g.strokeStyle = '#2a2622'; g.lineWidth = big ? 2.4 : 1.3; g.stroke();
      if (big) text(g, t, cx + c * (r - 21), cy + s * (r - 21), 15, '#2a2622', 'center', '700');
    }
    text(g, label, cx, cy + 27, 13, '#5c5347', 'center', '700');
    const a = a0 + sw * clamp(k, 0, 1), c = Math.cos(a), s = Math.sin(a);
    g.beginPath(); g.moveTo(cx - c * 13 - s * 3.6, cy - s * 13 + c * 3.6); g.lineTo(cx + c * (r - 9), cy + s * (r - 9)); g.lineTo(cx - c * 13 + s * 3.6, cy - s * 13 - c * 3.6); g.closePath(); g.fillStyle = '#d0301f'; g.fill();
    g.beginPath(); g.arc(cx, cy, 7, 0, 7); g.fillStyle = '#2a2622'; g.fill();
  };
  const m = [], sp = [], n = d.ev ? 5 : Math.floor(d.max / 1000);
  for (let i = 0; i <= n * 2; i++) m.push([d.ev ? i / 10 : (i * 500) / d.max, String(d.ev ? i * 10 : i / 2), i % 2 === 0]);
  for (let i = 0; i <= 16; i++) sp.push([i / 16, String(i * 20), i % 2 === 0]);
  face(82, d.k, m, d.ev ? '% мощности' : '× 1000 об/мин', d.ev ? 1 : d.red); face(W - 82, d.v / 320, sp, 'км/ч', 1);
  // Барабан
  const cx = W / 2, i = d.gears.indexOf(d.gear); g.save(); g.beginPath(); g.roundRect(cx - 42, 3, 84, 104, 9); g.fillStyle = '#2a2622'; g.fill(); g.beginPath(); g.roundRect(cx - 36, 9, 72, 92, 5); g.clip();
  const bg = g.createLinearGradient(0, 9, 0, 101); bg.addColorStop(0, '#4b443b'); bg.addColorStop(0.35, '#efe7d4'); bg.addColorStop(0.65, '#efe7d4'); bg.addColorStop(1, '#4b443b'); g.fillStyle = bg; g.fillRect(cx - 36, 9, 72, 92);
  const c = d.gear === 'R' || d.shift ? '#c42a1e' : '#1f1b17'; text(g, d.gear, cx, 55, 66, c, 'center', '800');
  if (d.gears[i + 1]) text(g, d.gears[i + 1], cx, 14, 26, 'rgba(20,16,12,.75)', 'center', '700'); if (d.gears[i - 1]) text(g, d.gears[i - 1], cx, 97, 26, 'rgba(20,16,12,.75)', 'center', '700'); g.restore();
  g.fillStyle = '#2a2622'; g.beginPath(); g.roundRect(cx - 48, 112, 96, 34, 6); g.fill(); text(g, d.speed, cx + 12, 129, 30, '#efe7d4', 'right', '800'); text(g, 'км/ч', cx + 16, 131, 15, '#cfc6b3', 'left', '700');
}

// Только для превью: в заезде угловой прибор собран из разметки HUD
function corner(g, d) {
  const cx = W / 2, cy = 78, r = 62, a0 = (140 * PI) / 180, sw = (260 * PI) / 180, band = (f0, f1, c) => { g.beginPath(); g.arc(cx, cy, r, a0 + sw * f0, a0 + sw * f1); g.strokeStyle = c; g.lineWidth = 9; g.stroke(); };
  g.beginPath(); g.arc(cx, cy, r + 9, 0, 7); g.fillStyle = 'rgba(20,24,28,.84)'; g.fill();
  band(0, 1, 'rgba(242,241,236,.2)'); if (!d.ev) band(d.red, 1, 'rgba(226,58,44,.65)'); band(0, d.k, fill(d));
  text(g, d.gear, cx, 60, 62, gearColor(d)); text(g, d.speed, cx, 106, 34, PAPER, 'center', '800');
}
const DRAW = { strip, arc, neon, retro, corner };

const fit = (cv, w) => { const k = Math.min(3, (window.devicePixelRatio || 1)) * (w / W), pw = Math.max(1, Math.round(W * k)), ph = Math.round(H * k); if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; } const g = cv.getContext('2d'); g.setTransform(pw / W, 0, 0, pw / W, 0, 0); g.clearRect(0, 0, W, H); return g; };

export class Dash {
  constructor(canvas) { this.cv = canvas; this.style = 'strip'; addEventListener('resize', () => { this.key = ''; }); }
  set(style) { this.style = DASHES[style] ? style : 'strip'; this.key = ''; document.body.dataset.dash = this.style; }

  state(car) {
    const P = car.P, ev = !!P.electric;
    return {
      ev, max: P.maxRpm, red: P.redline / P.maxRpm, rpm: car.rpm, v: car.kmh, speed: String(Math.round(car.kmh)), gear: car.gearName(), gears: ev ? ['R', 'D'] : ['R', 'N', '1', '2', '3', '4', '5', '6'],
      k: clamp(ev ? Math.abs(car.powerK || 0) : car.rpm / P.maxRpm, 0, 1), regen: ev && car.powerK < -0.02, shift: !ev && car.rpm > P.redline * 0.967 && car.gear !== 0,
    };
  }
  update(car) {
    if (this.style === 'corner') return;
    const d = this.state(car), w = this.cv.clientWidth, key = `${d.speed}|${d.gear}|${Math.round(d.k * 250)}|${d.regen}|${d.ev}|${d.max}|${w}|${this.style === 'retro' ? d.v.toFixed(1) : ''}`;
    if (key === this.key || !w) return; this.key = key;
    DRAW[this.style](fit(this.cv, w), d);
  }
  // Превью в настройках: пример на третьей передаче
  static preview(cv, style) {
    DRAW[style](fit(cv, cv.clientWidth || 170), { ev: false, max: 8500, red: 0.894, rpm: 6200, v: 124, speed: '124', gear: '3', gears: ['R', 'N', '1', '2', '3', '4', '5', '6'], k: 0.73, regen: false, shift: false });
  }
}
