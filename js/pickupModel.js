// Пикап 4×4: двойная кабина, открытый кузов, расширители арок, дуга с фарами и внедорожная резина.
// Приём тот же, что в carModel.js: сечения вдоль Z, нижняя кромка огибает колёсные арки.
import * as THREE from 'three';
import { PICKUP as SPEC } from './config.js';
import { curve, clamp, lerp, mergeParts } from './util.js';
import { loft, range, box, buildWheel, shadowBlob, plateTexture } from './carModel.js';

const ZF = SPEC.frontAxle, ZR = -SPEC.rearAxle, WY = SPEC.wheelRadius, ARCH = 0.53, NOSE = 2.62, TAIL = -2.7, BED = -1.04, CAB = -0.99;

const halfW = curve([[2.62, 0.84], [2.54, 0.92], [2.3, 0.97], [1.62, 0.985], [0.8, 0.965], [-1, 0.965], [-1.58, 0.985], [-2.4, 0.97], [-2.7, 0.95]]);
const shoulder = curve([[2.62, 1.05], [2.5, 1.11], [2, 1.16], [1.2, 1.19], [0, 1.2], [-1, 1.22], [-2.7, 1.24]]);
const topY = curve([[2.62, 1.08], [2.52, 1.17], [2.1, 1.245], [1.3, 1.3], [1.05, 1.3], [0.7, 1.24], [-1.04, 1.235]]);
const sill = curve([[2.62, 0.66], [2.3, 0.6], [1.2, 0.52], [-1.2, 0.52], [-2.2, 0.6], [-2.7, 0.7]]);
const roofY = curve([[1.16, 1.27], [0.66, 1.69], [0.4, 1.83], [0.1, 1.875], [-0.4, 1.89], [-0.85, 1.875], [-0.99, 1.84]]);
const cabW = curve([[1.16, 0.8], [0.7, 0.88], [0, 0.9], [-0.99, 0.885]]);

function bottomY(z) {
  let y = sill(z);
  for (const c of [ZF, ZR]) { const d = Math.abs(z - c); if (d < ARCH) y = Math.max(y, WY + Math.sqrt(ARCH * ARCH - d * d)); }
  return y;
}
function sideX(z, y) {
  const v = clamp((y - sill(z)) / (shoulder(z) - sill(z)), 0, 1);
  return halfW(z) * (1 - 0.045 * (1 - v) ** 2 - 0.028 * v ** 4) - 0.02 * Math.exp(-(((v - 0.45) / 0.18) ** 2)) * Math.exp(-(((z - 0) / 0.95) ** 6));
}
// s: 0..1 — борт снизу вверх, 1..2 — от плеча к центру капота
function bodyPoint(z, s, off = 0) {
  if (s <= 1) { const y = lerp(bottomY(z), shoulder(z), s); return new THREE.Vector3(sideX(z, y) + off, y, z); }
  const ys = shoulder(z), a = (s - 1) * Math.PI / 2, cx = Math.pow(Math.max(0, Math.cos(a)), 0.55);
  const hump = 0.045 * clamp((0.62 - cx) / 0.1, 0, 1) * clamp((z - 1) / 0.25, 0, 1) * clamp((2.6 - z) / 0.5, 0, 1);      // силовой горб капота
  return new THREE.Vector3(sideX(z, ys) * cx + off * Math.cos(a), ys + (topY(z) - ys) * Math.sin(a) + hump + off * Math.sin(a), z);
}
function cabinPoint(z, s, off = 0) {
  const yb = shoulder(z) - 0.02, yt = Math.max(roofY(z), yb + 0.02), wb = cabW(z), yr = yb + (yt - yb) * 0.86, wr = wb - 0.2 * (yr - yb);
  if (s <= 1) return new THREE.Vector3(lerp(wb, wr, s) + off, lerp(yb, yr, s), z);
  const a = (s - 1) * Math.PI / 2;
  return new THREE.Vector3(wr * Math.pow(Math.max(0, Math.cos(a)), 0.55) + off * Math.cos(a), yr + (yt - yr) * Math.sin(a) + off * Math.sin(a), z);
}
function cap(z, dir, fn, ss) {
  const pos = [], idx = [];
  for (const s of ss) { const p = fn(z, s); pos.push(p.x, p.y, p.z, -p.x, p.y, p.z); }
  for (let j = 0; j < ss.length - 1; j++) { const a = j * 2, b = a + 1, c = a + 2, d = a + 3; if (dir > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const patch = (z0, z1, [s0, s1], nz, ns, off, fn = bodyPoint) => loft(range(z0, z1, nz), range(0, 1, ns), (z, t) => fn(z, lerp(s0, s1, t), off));

export function buildPickupModel(envMap) {
  const std = (o) => new THREE.MeshStandardMaterial({ envMap, ...o }), glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xe5641c, metalness: 0.15, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06, envMap, envMapIntensity: 0.95 });
  const glass = std({ color: 0x0a0e12, metalness: 0.75, roughness: 0.08, envMapIntensity: 0.9 }), black = std({ color: 0x141618, metalness: 0.15, roughness: 0.62, envMapIntensity: 0.5 });
  const seam = glow(0.012, 0.013, 0.016), dark = new THREE.MeshBasicMaterial({ color: 0x050607, side: THREE.DoubleSide }), liner = std({ color: 0x1d2023, roughness: 0.85, envMapIntensity: 0.35, side: THREE.DoubleSide });
  const metal = std({ color: 0xa9afb4, metalness: 0.95, roughness: 0.3 }), hook = std({ color: 0xd8321f, metalness: 0.2, roughness: 0.5 });
  const lens = std({ color: 0x14181c, metalness: 0.6, roughness: 0.1 }), headOn = glow(2.7, 2.8, 3.0), amber = glow(1.7, 0.75, 0.12), tailMat = glow(0.75, 0.03, 0.02), reverseMat = new THREE.MeshBasicMaterial({ color: 0x3a3d40 });

  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = body, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; parent.add(m); return m; };
  const both = (fn) => { fn(1); fn(-1); };

  // Борта, капот, торцы
  const e = 0.0004, lower = range(0, 1, 10), upper = range(1, 2, 14);
  const zs = [...range(TAIL, ZR - ARCH - e, 6), ...range(ZR - ARCH + e, ZR + ARCH - e, 24), ...range(ZR + ARCH + e, ZF - ARCH - e, 14), ...range(ZF - ARCH + e, ZF + ARCH - e, 24), ...range(ZF + ARCH + e, 2.5, 5), 2.57, NOSE];
  add(loft(zs, lower, bodyPoint), paint, 0, 0, 0, body, true).receiveShadow = true;
  add(loft([...range(BED, 1, 6), ...range(1.05, 2.5, 18), 2.56, 2.59, NOSE], upper, bodyPoint), paint, 0, 0, 0, body, true);
  add(cap(NOSE, 1, bodyPoint, [...lower, ...upper.slice(1)]), paint); add(cap(TAIL, -1, bodyPoint, lower), paint);

  // Кузов: борт сверху, внутренние стенки, пол
  const rail = (z, s) => { const y = shoulder(z), x = sideX(z, y); return s === 0 ? new THREE.Vector3(x, y, z) : s === 1 ? new THREE.Vector3(x - 0.03, y + 0.022, z) : s === 2 ? new THREE.Vector3(0.82, y + 0.022, z) : new THREE.Vector3(0.81, 0.78, z); };
  add(loft(range(TAIL, BED, 6), [0, 1, 2, 3], rail, (z, s) => (s > 1 ? 1 : 0)), [paint, liner]);
  const bedL = BED - TAIL, bedZ = (BED + TAIL) / 2;
  add(box(1.64, 0.04, bedL - 0.12), liner, 0, 0.8, bedZ);
  for (let i = -4; i <= 4; i++) add(box(0.05, 0.025, bedL - 0.1), black, i * 0.17, 0.828, bedZ);
  add(box(1.64, 0.46, 0.03), liner, 0, 1.01, BED + 0.005); add(box(1.66, 0.47, 0.05), liner, 0, 1.02, TAIL + 0.06);
  add(box(1.72, 0.03, 0.09), black, 0, 1.262, TAIL + 0.04);
  both((s) => add(box(0.36, 0.26, 0.74), liner, s * 0.65, 0.93, ZR));          // внутренние арки

  // Запаска в кузове
  const spare = new THREE.Group(); spare.position.set(0, 1.0, -2.02); spare.rotation.x = 0.16; body.add(spare);
  add(new THREE.TorusGeometry(0.3, 0.115, 10, 28).rotateX(Math.PI / 2), black, 0, 0, 0, spare, true); add(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 20), metal, 0, 0, 0, spare);

  // Арки, рама, пороги
  for (const z of [ZF, ZR]) both((s) => {
    const g = new THREE.CylinderGeometry(ARCH + 0.004, ARCH + 0.004, 0.42, 24, 1, true, Math.PI * 0.42, Math.PI * 1.16); g.rotateZ(Math.PI / 2);
    add(g, dark, s * 0.75, WY, z); add(box(0.02, 0.62, 1.06), dark, s * 0.545, WY + 0.2, z);
  });
  const flare = (zc) => loft(range(Math.PI * 1.04, -Math.PI * 0.04, 24), [0, 1, 2], (a, k) => {
    const r = ARCH - 0.006 + [0, 0.02, 0.115][k], z = zc + Math.cos(a) * r, y = WY + Math.sin(a) * r;
    return new THREE.Vector3(sideX(z, Math.max(y, sill(z))) + [0.075, 0.08, 0.004][k], y, z);
  });
  add(flare(ZF), black, 0, 0, 0, body, true); add(flare(ZR), black, 0, 0, 0, body, true);
  add(box(1.06, 0.4, 4.7), dark, 0, 0.66, 0); both((s) => add(box(0.1, 0.13, 4.9), black, s * 0.44, 0.45, 0));
  both((s) => { add(box(0.17, 0.045, 1.82), black, s * 0.98, 0.42, 0.02, body, true); for (const z of [-0.62, 0.02, 0.66]) add(box(0.3, 0.04, 0.06), black, s * 0.82, 0.43, z); });
  for (const z of [ZF, ZR]) { add(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 10).rotateZ(Math.PI / 2), black, 0, WY, z, root); add(new THREE.SphereGeometry(0.13, 12, 8), black, z > 0 ? 0.2 : 0, WY, z, root); }

  // Швы дверей и капота, ручки
  const line = (z0, z1, s, nz, ns) => add(patch(z0, z1, s, nz, ns, 0.002), seam);
  for (const z of [0.86, -0.1, -0.93]) line(z, z + 0.012, [0.06, 1], 1, 12);
  line(-0.93, 0.87, [0.055, 0.07], 14, 1); line(BED, BED + 0.014, [0.02, 1], 1, 10);
  line(1.1, 2.5, [1.3, 1.313], 12, 1); line(2.49, 2.502, [1.3, 2], 1, 10);
  add(patch(0.02, 0.2, [0.8, 0.85], 3, 1, 0.014), black); add(patch(-0.84, -0.66, [0.8, 0.85], 3, 1, 0.014), black);
  add(patch(-0.96, 1.05, [0.13, 0.25], 14, 2, 0.012), black);                    // защитный молдинг
  for (const z of [1.42, 1.52, 1.62]) add(patch(z, z + 0.05, [1.66, 1.86], 1, 6, 0.006), seam);

  // Нос: решётка, фары, силовой бампер, лебёдка
  add(box(1.3, 0.27, 0.05), dark, 0, 0.915, NOSE + 0.004); add(box(1.38, 0.045, 0.07), black, 0, 1.055, NOSE); add(box(1.34, 0.075, 0.03), black, 0, 0.915, NOSE + 0.028);
  for (let i = -7; i <= 7; i++) if (Math.abs(i) > 2) add(box(0.02, 0.25, 0.03), black, i * 0.085, 0.915, NOSE + 0.022);
  for (const x of [-0.24, 0, 0.24]) add(box(0.1, 0.02, 0.012), amber, x, 1.055, NOSE + 0.038);
  both((s) => {
    const lamp = new THREE.Group(); lamp.position.set(s * 0.76, 0.945, NOSE - 0.025); lamp.rotation.y = s * 0.3; body.add(lamp);
    add(box(0.25, 0.22, 0.1), lens, 0, 0, 0, lamp); add(box(0.22, 0.024, 0.02), headOn, 0, 0.085, 0.05, lamp); add(box(0.024, 0.17, 0.02), headOn, s * 0.1, 0, 0.05, lamp);
    add(box(0.09, 0.07, 0.02), headOn, -s * 0.03, -0.01, 0.05, lamp); add(box(0.2, 0.018, 0.02), amber, 0, -0.09, 0.05, lamp);
    const end = add(box(0.42, 0.24, 0.17), black, s * 0.77, 0.67, NOSE + 0.0, body, true); end.rotation.y = s * 0.42;
    add(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 18).rotateX(Math.PI / 2), headOn, s * 0.62, 0.68, NOSE + 0.13);
    add(new THREE.TorusGeometry(0.045, 0.014, 8, 16), hook, s * 0.36, 0.57, NOSE + 0.14);
  });
  add(box(1.3, 0.24, 0.2), black, 0, 0.67, NOSE + 0.02, body, true); add(new THREE.CylinderGeometry(0.05, 0.05, 0.42, 14).rotateZ(Math.PI / 2), metal, 0, 0.69, NOSE + 0.12); add(box(0.5, 0.13, 0.03), dark, 0, 0.69, NOSE + 0.11);
  const skid = add(box(0.9, 0.03, 0.46), metal, 0, 0.47, NOSE - 0.1); skid.rotation.x = -0.6;

  // Корма: вертикальные фонари, бампер-ступенька, выхлоп
  both((s) => {
    add(box(0.13, 0.34, 0.06), lens, s * 0.865, 1.02, TAIL - 0.005); add(box(0.075, 0.3, 0.02), tailMat, s * 0.865, 1.02, TAIL - 0.036); add(box(0.075, 0.05, 0.022), reverseMat, s * 0.865, 1.0, TAIL - 0.04);
    add(box(0.02, 0.24, 0.36), black, s * 0.8, 0.42, ZR - 0.62);                 // брызговики
  });
  add(box(0.9, 0.022, 0.02), tailMat, 0, 1.2, TAIL - 0.012); add(box(0.26, 0.05, 0.02), black, 0, 1.08, TAIL - 0.008);
  add(box(1.8, 0.17, 0.2), black, 0, 0.66, TAIL - 0.03, body, true); add(box(1.1, 0.02, 0.17), metal, 0, 0.755, TAIL - 0.04);
  add(box(0.52, 0.12, 0.012), new THREE.MeshLambertMaterial({ map: plateTexture('GR 4404') }), 0, 0.665, TAIL - 0.137).rotation.y = Math.PI;
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 14, 1, true).rotateX(Math.PI / 2), std({ color: 0xa9afb4, metalness: 0.95, roughness: 0.3, side: THREE.DoubleSide }), -0.62, 0.5, TAIL - 0.02);

  // Кабина (скрывается в виде с капота)
  const cabin = new THREE.Group(); body.add(cabin);
  const css = [0, 0.1, ...range(0.18, 0.9, 5), 1, 1.12, ...range(1.22, 2, 9)], czs = [...range(CAB, 0.36, 22), ...range(0.4, 1.16, 14)];
  const cab = loft(czs, css, cabinPoint, (z, s) => { if (s > 1.16) return z > 0.4 ? 1 : 0; if (s > 0.92 || s < 0.14) return 0; return z < -0.87 ? 0 : 1; });
  const cm = new THREE.Mesh(cab, [paint, glass]); cm.castShadow = true; cabin.add(cm);
  add(cap(CAB, -1, cabinPoint, css), paint, 0, 0, 0, cabin); add(box(1.3, 0.38, 0.02), glass, 0, 1.55, CAB - 0.006, cabin);
  add(patch(-0.13, -0.05, [0.14, 0.93], 1, 5, 0.004, cabinPoint), black, 0, 0, 0, cabin);
  both((s) => {
    const arm = add(box(0.2, 0.03, 0.06), black, s * 0.95, 1.3, 0.78, cabin); arm.rotation.z = s * 0.2;
    add(box(0.13, 0.21, 0.1), black, s * 1.08, 1.37, 0.77, cabin, true); add(box(0.105, 0.17, 0.01), glass, s * 1.08, 1.37, 0.716, cabin);
    add(box(0.035, 0.035, 1.15), black, s * 0.68, 1.905, -0.3, cabin, true); for (const z of [0.2, -0.3, -0.8]) add(box(0.04, 0.05, 0.05), black, s * 0.68, 1.875, z, cabin);
  });
  // Люстра на крыше
  add(box(1.16, 0.09, 0.09), black, 0, 1.94, 0.24, cabin, true);
  for (let i = -3; i <= 3; i++) add(box(0.12, 0.05, 0.015), i % 2 ? headOn : amber, i * 0.155, 1.942, 0.29, cabin);
  // Дуга в кузове
  const tube = (l) => new THREE.CylinderGeometry(0.036, 0.036, l, 12);
  both((s) => { add(tube(0.76), black, s * 0.74, 1.58, BED - 0.12, cabin, true); const st = add(tube(0.98), black, s * 0.76, 1.55, BED - 0.5, cabin, true); st.rotation.x = 0.88; });
  add(tube(1.5).rotateZ(Math.PI / 2), black, 0, 1.95, BED - 0.12, cabin, true);

  const blob = shadowBlob(3.2, 6.3); root.add(blob);
  const rimMat = std({ color: 0x1b1d20, metalness: 0.7, roughness: 0.38 }), rubber = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.92 }), caliperMat = std({ color: 0xf2b705, roughness: 0.45, metalness: 0.2 });
  const wheels = [0, 1, 2, 3].map((i) => buildWheel(i, { rimMat, rubber, metal, dark, caliperMat }, WY, 0.272));
  // Зубья протектора: два ряда шашек по краям и один по центру
  const parts = [], B = box(1, 1, 1);
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * Math.PI * 2;
    for (const [x, w, da] of [[-0.098, 0.07, 0], [0.098, 0.07, 0.12], [0, 0.085, 0.06]]) { const t = a + da; parts.push({ geo: B, pos: [x, Math.cos(t) * (WY - 0.002), Math.sin(t) * (WY - 0.002)], rot: [t, 0, 0], scale: [w, 0.034, 0.058] }); }
  }
  const knobs = mergeParts(parts);
  for (const w of wheels) { const m = new THREE.Mesh(knobs, rubber); m.castShadow = true; w.spin.add(m); w.camber.scale.x = w.front ? 1.18 : 1.05; root.add(w.pivot); }
  return { root, body, cabin, wheels, blob, paint, rimMat, tailMat, reverseMat, setRimStyle(n) { wheels.forEach((w) => w.styles.forEach((s, i) => { s.visible = i === n; })); } };
}
