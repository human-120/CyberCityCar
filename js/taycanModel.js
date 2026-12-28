// Porsche Taycan: низкий нос, покатая крыша, четыре двери, четырёхточечные фары и фонарь на всю корму.
// Тот же приём, что в carModel.js: сечения вдоль Z, нижняя кромка огибает колёсные арки.
import * as THREE from 'three';
import { TAYCAN as SPEC } from './config.js';
import { curve, clamp, lerp, canvasTexture } from './util.js';
import { loft, range, box, buildWheel, shadowBlob, plateTexture } from './carModel.js';

const ZF = SPEC.frontAxle, ZR = -SPEC.rearAxle, WY = SPEC.wheelRadius, ARCH = 0.425, NOSE = 2.44, TAIL = -2.52;

const halfW = curve([[2.44, 0.6], [2.39, 0.72], [2.25, 0.845], [1.95, 0.935], [1.48, 0.968], [0.9, 0.935], [0, 0.925], [-0.8, 0.945], [-1.42, 0.983], [-1.95, 0.955], [-2.32, 0.88], [-2.52, 0.79]]);
const shoulder = curve([[2.44, 0.5], [2.39, 0.56], [2.25, 0.655], [1.95, 0.76], [1.48, 0.825], [0.9, 0.84], [0, 0.865], [-0.8, 0.915], [-1.42, 0.955], [-1.95, 0.955], [-2.52, 0.9]]);
const topY = curve([[2.44, 0.52], [2.39, 0.585], [2.25, 0.665], [1.95, 0.74], [1.48, 0.805], [1.0, 0.87], [0, 0.94], [-1, 0.985], [-1.9, 1.035], [-2.35, 1.03], [-2.52, 0.975]]);
const sill = curve([[2.44, 0.26], [2.33, 0.19], [2.05, 0.155], [0, 0.15], [-1.85, 0.17], [-2.25, 0.27], [-2.52, 0.38]]);
const roofY = curve([[1.18, 0.875], [0.85, 1.015], [0.35, 1.225], [0, 1.325], [-0.35, 1.372], [-0.75, 1.365], [-1.2, 1.292], [-1.7, 1.17], [-2.1, 1.07], [-2.26, 1.035]]);
const cabW = curve([[1.18, 0.63], [0.85, 0.725], [0.35, 0.8], [-0.35, 0.815], [-1.0, 0.8], [-1.6, 0.735], [-2.0, 0.645], [-2.26, 0.55]]);

function bottomY(z) {
  let y = sill(z);
  for (const c of [ZF, ZR]) { const d = Math.abs(z - c); if (d < ARCH) y = Math.max(y, WY + Math.sqrt(ARCH * ARCH - d * d)); }
  return y;
}
function sideX(z, y) {
  const lo = sill(z), hi = shoulder(z), v = clamp((y - lo) / (hi - lo), 0, 1);
  let x = halfW(z) * (1 - 0.055 * (1 - v) ** 2 - 0.045 * v ** 3);
  x -= 0.03 * Math.exp(-(((v - 0.34) / 0.2) ** 2)) * Math.exp(-(((z - 0.05) / 0.95) ** 4));     // выборка на дверях
  for (const c of [ZF, ZR]) x += 0.03 * Math.exp(-(((Math.hypot(z - c, y - WY) - 0.44) / 0.1) ** 2)) * clamp((y - 0.2) / 0.15, 0, 1);
  return x;
}
// s: 0..1 — борт снизу вверх, 1..2 — от плеча к центру капота
function bodyPoint(z, s, off = 0) {
  if (s <= 1) { const y = lerp(bottomY(z), shoulder(z), s); return new THREE.Vector3(sideX(z, y) + off, y, z); }
  const ys = shoulder(z), yt = topY(z), a = (s - 1) * Math.PI / 2, cx = Math.pow(Math.max(0, Math.cos(a)), 0.7);
  let y = ys + (yt - ys) * Math.sin(a);
  const wing = Math.exp(-(((z - 1.62) / 0.62) ** 2)) * 0.085 + Math.exp(-(((z + 1.42) / 0.6) ** 2)) * 0.035;   // крылья выше капота
  y += wing * Math.exp(-(((cx - 0.8) / 0.16) ** 2)) * Math.sin(a) ** 0.45;
  return new THREE.Vector3(sideX(z, ys) * cx + off * Math.cos(a), y + off * Math.sin(a), z);
}
function cabinPoint(z, s, off = 0) {
  const yb = shoulder(z) - 0.02, yt = Math.max(roofY(z), yb + 0.02), wb = cabW(z), yr = yb + (yt - yb) * 0.8, wr = wb - 0.48 * (yr - yb);
  if (s <= 1) return new THREE.Vector3(lerp(wb, wr, s) + 0.014 * Math.sin(s * Math.PI) + off, lerp(yb, yr, s), z);
  const a = (s - 1) * Math.PI / 2;
  return new THREE.Vector3(wr * Math.pow(Math.max(0, Math.cos(a)), 0.72) + off * Math.cos(a), yr + (yt - yr) * Math.sin(a) + off * Math.sin(a), z);
}
function cap(z, dir) {
  const ss = [...range(0, 1, 8), ...range(1, 2, 8).slice(1)], pos = [], idx = [];
  for (const s of ss) { const p = bodyPoint(z, s); pos.push(p.x, p.y, p.z, -p.x, p.y, p.z); }
  for (let j = 0; j < ss.length - 1; j++) { const a = j * 2, b = a + 1, c = a + 2, d = a + 3; if (dir > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Накладка по форме кузова; f(u) задаёт края по s
const patch = (z0, z1, f, nz, ns, off, fn = bodyPoint) => loft(range(z0, z1, nz), range(0, 1, ns), (z, t) => { const [a, b] = typeof f === 'function' ? f((z - z0) / (z1 - z0)) : f; return fn(z, lerp(a, b, t), off); });

export function buildTaycanModel(envMap) {
  const std = (o) => new THREE.MeshStandardMaterial({ envMap, ...o }), glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xe8e6df, metalness: 0.2, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.04, envMap, envMapIntensity: 1 });
  const glass = std({ color: 0x080b0f, metalness: 0.8, roughness: 0.06, envMapIntensity: 0.95 }), black = std({ color: 0x0f1113, metalness: 0.25, roughness: 0.5, envMapIntensity: 0.5 });
  const seam = glow(0.012, 0.013, 0.016), dark = new THREE.MeshBasicMaterial({ color: 0x050607, side: THREE.DoubleSide }), metal = std({ color: 0xa9afb4, metalness: 0.95, roughness: 0.28 });
  const lens = std({ color: 0x0c0f13, metalness: 0.7, roughness: 0.08 }), headOn = glow(2.8, 3.0, 3.4), tailMat = glow(0.75, 0.03, 0.02), reverseMat = new THREE.MeshBasicMaterial({ color: 0x3a3d40 });

  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const both = (fn) => { fn(1); fn(-1); };

  // Кузов
  const e = 0.0004;
  const zs = [...range(TAIL, ZR - ARCH - e, 9), ...range(ZR - ARCH + e, ZR + ARCH - e, 22), ...range(ZR + ARCH + e, ZF - ARCH - e, 18), ...range(ZF - ARCH + e, ZF + ARCH - e, 22), ...range(ZF + ARCH + e, 2.34, 8), 2.38, 2.41, NOSE];
  const ss = [...range(0, 1, 11), ...range(1, 2, 16).slice(1)];
  add(loft(zs, ss, bodyPoint), paint); add(cap(TAIL, -1), paint); add(cap(NOSE, 1), paint);
  for (const z of [ZF, ZR]) both((s) => {
    const g = new THREE.CylinderGeometry(ARCH + 0.004, ARCH + 0.004, 0.36, 24, 1, true, Math.PI * 0.42, Math.PI * 1.16); g.rotateZ(Math.PI / 2);
    add(g, dark, s * 0.76, WY, z); add(box(0.02, 0.6, 0.86), dark, s * 0.585, WY + 0.12, z);
  });
  add(box(1.14, 0.34, 4.5), dark, 0, 0.36, -0.03); add(box(1.74, 0.05, 1.95), dark, 0, 0.175, 0.03);     // ровное днище с батареей

  // Швы: четыре двери, капот, крышка, лючок зарядки
  const line = (z0, z1, a, b, nz, ns) => add(patch(z0, z1, [a, b], nz, ns, 0.002), seam);
  line(0.86, 0.872, 0.1, 1, 1, 12); line(-0.26, -0.248, 0.1, 1, 1, 12); line(-1.02, -1.008, 0.42, 1, 1, 8); line(-1.0, 0.865, 0.1, 0.113, 20, 1);
  line(1.2, 2.16, 1.42, 1.432, 14, 1); line(2.16, 2.172, 1.42, 2, 1, 12); line(-2.4, -2.28, 1.3, 1.315, 3, 1);
  for (const z of [0.02, -0.92]) add(patch(z - 0.17, z, [0.77, 0.81], 5, 1, 0.003), black);              // утопленные ручки
  line(1.0, 1.008, 0.55, 0.86, 1, 4); line(1.13, 1.138, 0.55, 0.86, 1, 4); line(1.0, 1.138, 0.855, 0.868, 2, 1); line(1.0, 1.138, 0.545, 0.558, 2, 1);
  add(patch(-0.95, 1.0, [0, 0.085], 20, 1, 0.012), black);                                                 // чёрный порог
  add(patch(0.93, 0.985, (u) => [0.2, lerp(0.62, 0.5, u)], 2, 6, 0.004), dark);                            // щель за передним колесом

  // Нос: четырёхточечные фары, «слёзы» воздухозаборников под ними, широкая нижняя решётка
  add(patch(2.03, 2.3, (u) => [lerp(1.1, 1.06, u), lerp(1.48, 1.5, u)], 9, 8, 0.004), lens);
  for (const [z, a] of [[2.09, 1.15], [2.09, 1.31], [2.19, 1.13], [2.19, 1.3]]) add(patch(z, z + 0.045, [a, a + 0.085], 2, 2, 0.01), headOn);
  add(patch(2.2, 2.36, (u) => [lerp(0.34, 0.3, u), lerp(1.04, 1.02, u)], 5, 10, 0.004), dark);
  add(patch(2.3, 2.325, [0.42, 0.98], 1, 8, 0.012), headOn);                                                // вертикальная ходовая полоска
  add(box(1.12, 0.12, 0.03), dark, 0, 0.325, NOSE - 0.006); for (const y of [0.3, 0.345]) add(box(1.1, 0.01, 0.02), black, 0, y, NOSE + 0.01);
  const lip = add(box(1.46, 0.022, 0.34), black, 0, 0.185, 2.27); lip.rotation.x = 0.04;
  both((s) => { const w = add(box(0.34, 0.022, 0.4), black, s * 0.78, 0.18, 2.08); w.rotation.y = s * 0.5; });

  // Корма: фонарь на всю ширину с заходом на крылья, выдвижной спойлер, диффузор без выхлопа
  add(box(1.5, 0.1, 0.02), lens, 0, 0.865, TAIL - 0.006); add(box(1.54, 0.024, 0.02), tailMat, 0, 0.888, TAIL - 0.017);
  add(patch(TAIL, TAIL + 0.26, (u) => [lerp(0.93, 0.965, u), lerp(0.985, 0.99, u)], 5, 2, 0.006), tailMat);
  const word = canvasTexture(512, 64, (g, w, h) => { g.fillStyle = '#fff'; g.font = '700 46px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; [...'TAYCAN'].forEach((c, i) => g.fillText(c, w / 2 + (i - 2.5) * 62, h / 2)); });
  const wm = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.078), new THREE.MeshBasicMaterial({ map: word, transparent: true, color: new THREE.Color(1.5, 0.12, 0.1) })); wm.position.set(0, 0.845, TAIL - 0.018); wm.rotation.y = Math.PI; body.add(wm);
  both((s) => add(box(0.14, 0.022, 0.02), reverseMat, s * 0.5, 0.835, TAIL - 0.017));
  add(box(0.52, 0.12, 0.012), new THREE.MeshLambertMaterial({ map: plateTexture('EV 2099') }), 0, 0.66, TAIL - 0.008).rotation.y = Math.PI;
  add(box(1.44, 0.2, 0.05), black, 0, 0.45, TAIL + 0.02); const diff = add(box(1.34, 0.03, 0.55), black, 0, 0.27, TAIL + 0.17); diff.rotation.x = 0.34;
  for (let i = -3; i <= 3; i++) add(box(0.014, 0.13, 0.4), black, i * 0.19, 0.27, TAIL + 0.13);
  const sp = add(box(1.18, 0.018, 0.17), black, 0, 1.055, -2.36); sp.rotation.x = -0.1;

  // Кабина: тёмная панорамная крыша, четыре боковых стекла
  const cabin = new THREE.Group(); body.add(cabin);
  const czs = [...range(-2.26, -1.48, 10), ...range(-1.46, 0.3, 22), ...range(0.32, 1.18, 14)], css = [0, 0.08, ...range(0.16, 0.9, 6), 1, 1.1, ...range(1.2, 2, 9)];
  const cab = loft(czs, css, cabinPoint, (z, s) => { if (s > 1.14) return (z < 0.12 && z > -0.12) || (z < -0.92 && z > -1.08) || z < -2.12 ? 0 : 1; if (s > 0.92 || s < 0.1) return 0; return z < -1.47 - s * 0.12 ? 0 : 1; });
  cabin.add(new THREE.Mesh(cab, [paint, glass]));
  for (const z of [-0.29, -1.2]) add(patch(z, z + 0.055, [0.1, 0.93], 1, 6, 0.004, cabinPoint), black, 0, 0, 0, cabin);
  add(patch(-1.5, 1.0, [0.055, 0.09], 24, 1, 0.006, cabinPoint), black, 0, 0, 0, cabin);
  both((s) => {
    const arm = add(box(0.16, 0.02, 0.05), black, s * 0.86, 0.925, 0.66, cabin); arm.rotation.z = s * 0.25;
    const m = add(new THREE.SphereGeometry(1, 16, 10), paint, s * 0.985, 0.975, 0.65, cabin); m.scale.set(0.105, 0.062, 0.07);
    const g = add(new THREE.CircleGeometry(1, 20), glass, s * 0.985, 0.975, 0.61, cabin); g.scale.set(0.088, 0.05, 1); g.rotation.y = Math.PI;
  });

  const blob = shadowBlob(3.05, 5.9); root.add(blob);
  const rimMat = std({ color: 0xb9bec4, metalness: 0.85, roughness: 0.3 }), rubber = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.88 }), caliperMat = std({ color: 0xb6ff3a, roughness: 0.45, metalness: 0.2 });
  const wheels = [0, 1, 2, 3].map((i) => buildWheel(i, { rimMat, rubber, metal, dark, caliperMat }, WY, 0.278)); wheels.forEach((w) => root.add(w.pivot));
  return { root, body, cabin, wheels, blob, paint, rimMat, tailMat, reverseMat, setRimStyle(n) { wheels.forEach((w) => w.styles.forEach((s, i) => { s.visible = i === n; })); } };
}
