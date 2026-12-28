// 3D-модель машины. Кузов — параметрическая поверхность: сечения вдоль оси Z, нижняя кромка огибает колёсные арки.
// Оси: +Z — вперёд, +X — влево, +Y — вверх. Начало координат — на земле под центром масс.
import * as THREE from 'three';
import { CAR } from './config.js';
import { curve, clamp, lerp, canvasTexture } from './util.js';

const ZF = CAR.frontAxle, ZR = -CAR.rearAxle, WY = CAR.wheelRadius, ARCH = 0.415;

const halfW = curve([[2.29, 0.6], [2.22, 0.71], [2.0, 0.83], [1.7, 0.895], [1.35, 0.915], [0.5, 0.875], [-0.4, 0.88], [-1.25, 0.945], [-1.8, 0.915], [-2.13, 0.83]]);
const shoulder = curve([[2.29, 0.5], [2.22, 0.56], [2.0, 0.645], [1.6, 0.745], [1.35, 0.778], [0.8, 0.805], [0, 0.835], [-0.8, 0.885], [-1.3, 0.925], [-1.8, 0.925], [-2.13, 0.885]]);
const topY = curve([[2.29, 0.525], [2.22, 0.595], [2.0, 0.69], [1.6, 0.785], [1.35, 0.825], [0.8, 0.9], [0, 0.94], [-1, 0.965], [-1.8, 0.975], [-2.13, 0.94]]);
const sill = curve([[2.29, 0.27], [2.2, 0.2], [2.0, 0.17], [0, 0.17], [-1.6, 0.19], [-2.0, 0.3], [-2.13, 0.36]]);

function bottomY(z) {
  let y = sill(z);
  for (const c of [ZF, ZR]) {
    const d = Math.abs(z - c);
    if (d < ARCH) y = Math.max(y, WY + Math.sqrt(ARCH * ARCH - d * d));
  }
  return y;
}

function sideX(z, y) {
  const lo = sill(z), hi = shoulder(z);
  const v = clamp((y - lo) / (hi - lo), 0, 1);
  let x = halfW(z) * (1 - 0.06 * (1 - v) ** 2 - 0.04 * v ** 3);
  // Продольная «талия» на двери
  x -= 0.022 * Math.exp(-(((v - 0.42) / 0.2) ** 2)) * Math.exp(-(((z - 0.1) / 0.75) ** 4));
  for (const c of [ZF, ZR]) {
    const r = Math.hypot(z - c, y - WY);
    x += 0.04 * Math.exp(-(((r - 0.425) / 0.095) ** 2)) * clamp((y - 0.2) / 0.15, 0, 1);
  }
  return x;
}

// s: 0..1 — борт снизу вверх, 1..2 — от плеча к центру капота/крышки
function bodyPoint(z, s, off = 0) {
  if (s <= 1) {
    const y = lerp(bottomY(z), shoulder(z), s);
    return new THREE.Vector3(sideX(z, y) + off, y, z);
  }
  const ys = shoulder(z), yt = topY(z), xs = sideX(z, ys), a = (s - 1) * Math.PI / 2;
  const cx = Math.pow(Math.max(0, Math.cos(a)), 0.72);
  let y = ys + (yt - ys) * Math.sin(a);
  const fender = Math.exp(-(((z - 1.35) / 0.6) ** 2)) * 0.05 + Math.exp(-(((z + 1.3) / 0.6) ** 2)) * 0.03;
  y += fender * Math.exp(-(((cx - 0.8) / 0.13) ** 2)) * Math.sin(a) ** 0.5;
  return new THREE.Vector3(xs * cx + off * Math.cos(a), y + off * Math.sin(a), z);
}

export const range = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

// Зеркальная сетка из функции point(z, s): левая и правая половины
export function loft(zs, ss, point, groupOf = null, mirror = true) {
  const pos = [], groups = [[], []], cols = ss.length;
  const sides = mirror ? [1, -1] : [1];
  for (const side of sides) {
    const base = pos.length / 3;
    for (const z of zs) for (const s of ss) { const p = point(z, s); pos.push(p.x * side, p.y, p.z); }
    for (let i = 0; i < zs.length - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = base + i * cols + j, b = a + 1, c = a + cols, d = c + 1;
        const g = groups[groupOf ? groupOf((zs[i] + zs[i + 1]) / 2, (ss[j] + ss[j + 1]) / 2) : 0];
        if (side > 0) g.push(a, b, c, b, d, c); else g.push(a, c, b, b, c, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([...groups[0], ...groups[1]]);
  g.computeVertexNormals();
  weldMirror(g);
  if (groupOf) { g.addGroup(0, groups[0].length, 0); g.addGroup(groups[0].length, groups[1].length, 1); }
  return g;
}

// Сглаживание нормалей на стыке половин (x = 0)
function weldMirror(g) {
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getX(i)) < 1e-4) {
      const y = n.getY(i), z = n.getZ(i), l = Math.hypot(y, z) || 1;
      n.setXYZ(i, 0, y / l, z / l);
    }
  }
}

// Торец кузова: полосы между левым и правым краем
function cap(z, dir) {
  const ss = [...range(0, 1, 8), ...range(1, 2, 8).slice(1)];
  const pos = [], idx = [];
  for (const s of ss) { const p = bodyPoint(z, s); pos.push(p.x, p.y, p.z, -p.x, p.y, p.z); }
  for (let j = 0; j < ss.length - 1; j++) {
    const a = j * 2, b = a + 1, c = a + 2, d = a + 3;
    if (dir > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Накладка, повторяющая форму кузова (фары, швы, полосы)
const patch = (z0, z1, s0, s1, nz, ns, off, fn = bodyPoint, shape = null) =>
  loft(range(z0, z1, nz), range(0, 1, ns), (z, t) => {
    const u = (z - z0) / (z1 - z0);
    const [a, b] = shape ? shape(u) : [s0, s1];
    return fn(z, lerp(a, b, t), off);
  });

// ---- Кабина ----
const roofY = curve([[1.0, 0.89], [0.75, 1.0], [0.3, 1.185], [0.05, 1.25], [-0.25, 1.275], [-0.6, 1.262], [-1.0, 1.18], [-1.4, 1.065], [-1.74, 0.965]]);
const cabW = curve([[1.0, 0.6], [0.75, 0.695], [0.3, 0.765], [-0.25, 0.785], [-0.9, 0.765], [-1.4, 0.68], [-1.74, 0.55]]);
function cabinPoint(z, s, off = 0) {
  const yb = shoulder(z) - 0.02, yt = Math.max(roofY(z), yb + 0.02), wb = cabW(z);
  const yr = yb + (yt - yb) * 0.8, wr = wb - 0.46 * (yr - yb);
  if (s <= 1) return new THREE.Vector3(lerp(wb, wr, s) + 0.012 * Math.sin(s * Math.PI) + off, lerp(yb, yr, s), z);
  const a = (s - 1) * Math.PI / 2;
  return new THREE.Vector3(wr * Math.pow(Math.max(0, Math.cos(a)), 0.72) + off * Math.cos(a), yr + (yt - yr) * Math.sin(a) + off * Math.sin(a), z);
}

export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

export function buildCarModel(envMap) {
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xc4261d, metalness: 0.12, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05, envMap, envMapIntensity: 0.95 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0a0e12, metalness: 0.75, roughness: 0.08, envMap, envMapIntensity: 0.9 });
  const black = new THREE.MeshStandardMaterial({ color: 0x111315, metalness: 0.2, roughness: 0.55, envMap, envMapIntensity: 0.45 });
  const seam = new THREE.MeshBasicMaterial({ color: 0x0b0c0e });
  const dark = new THREE.MeshBasicMaterial({ color: 0x050607, side: THREE.DoubleSide });
  const metal = new THREE.MeshStandardMaterial({ color: 0xa9afb4, metalness: 0.95, roughness: 0.28, envMap });
  const lampGlass = new THREE.MeshStandardMaterial({ color: 0x15191d, metalness: 0.6, roughness: 0.1, envMap });
  const headOn = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.7, 2.9) });
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.03, 0.02) });
  const reverseMat = new THREE.MeshBasicMaterial({ color: 0x3a3d40 });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = body, shadow = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = shadow; parent.add(m);
    return m;
  };
  const both = (fn) => { fn(1); fn(-1); };

  // Кузов
  const eps = 0.0004, zs = [];
  zs.push(...range(-2.13, ZR - ARCH - eps, 7), ...range(ZR - ARCH + eps, ZR + ARCH - eps, 22), ...range(ZR + ARCH + eps, ZF - ARCH - eps, 16),
    ...range(ZF - ARCH + eps, ZF + ARCH - eps, 22), ...range(ZF + ARCH + eps, 2.2, 7), 2.25, 2.29);
  const ss = [...range(0, 1, 11), ...range(1, 2, 14).slice(1)];
  const shell = add(loft(zs, ss, bodyPoint), paint, 0, 0, 0, body, true);
  shell.receiveShadow = true;
  add(cap(-2.13, -1), paint); add(cap(2.29, 1), paint);

  // Арки и днище
  for (const z of [ZF, ZR]) both((s) => {
    const g = new THREE.CylinderGeometry(ARCH + 0.004, ARCH + 0.004, 0.36, 24, 1, true, Math.PI * 0.42, Math.PI * 1.16);
    g.rotateZ(Math.PI / 2);
    add(g, dark, s * 0.72, WY, z);
    add(box(0.02, 0.6, 0.84), dark, s * 0.545, WY + 0.12, z);
  });
  add(box(1.06, 0.34, 4.1), dark, 0, 0.36, 0.02);
  add(box(1.66, 0.05, 1.62), dark, 0, 0.19, 0.05);

  // Швы: двери, капот, крышка багажника
  const line = (z0, z1, s0, s1, nz, ns) => add(patch(z0, z1, s0, s1, nz, ns, 0.002), seam);
  line(0.74, 0.752, 0.12, 1.0, 1, 12); line(-0.47, -0.458, 0.12, 1.0, 1, 12);
  line(-0.46, 0.745, 0.115, 0.13, 14, 1);
  line(1.0, 1.86, 1.36, 1.373, 12, 1); line(1.86, 1.872, 1.36, 2, 1, 10);
  line(-2.06, -1.75, 1.36, 1.373, 5, 1);
  add(patch(-0.36, -0.2, 0.74, 0.79, 4, 1, 0.012), black); // ручки
  // Вентиляция капота и крыльев
  for (const z of [1.18, 1.27, 1.36]) add(patch(z, z + 0.045, 1.52, 1.76, 1, 8, 0.004), seam);
  add(patch(0.8, 0.9, 0.3, 0.72, 2, 6, 0.004), black);

  // Передняя часть: рот, сплиттер, фары
  add(box(1.02, 0.15, 0.03), dark, 0, 0.345, 2.283);
  add(box(0.78, 0.035, 0.03), dark, 0, 0.475, 2.283);
  for (let i = -4; i <= 4; i++) add(box(0.014, 0.14, 0.02), black, i * 0.11, 0.345, 2.3);
  both((s) => add(patchBox(0.2, 0.12), dark, s * 0.68, 0.36, 2.2).rotation.set(0, s * 0.62, 0));
  const plate = new THREE.Shape();
  plate.moveTo(-0.86, -0.3); plate.lineTo(-0.86, 0.12); plate.quadraticCurveTo(-0.8, 0.42, -0.55, 0.5);
  plate.lineTo(0.55, 0.5); plate.quadraticCurveTo(0.8, 0.42, 0.86, 0.12); plate.lineTo(0.86, -0.3);
  const splitter = new THREE.ExtrudeGeometry(plate, { depth: 0.022, bevelEnabled: false });
  splitter.rotateX(Math.PI / 2);
  add(splitter, black, 0, 0.165, 1.87, body, true);

  const lampShape = (u) => [lerp(1.2, 1.1, u), lerp(1.36, 1.62, u)];
  add(patch(1.74, 2.14, 0, 0, 10, 8, 0.004, bodyPoint, lampShape), lampGlass);
  add(patch(2.02, 2.1, 0, 0, 3, 8, 0.009, bodyPoint, (u) => [lerp(1.17, 1.16, u), lerp(1.5, 1.55, u)]), headOn);
  add(patch(1.8, 2.02, 0, 0, 6, 2, 0.009, bodyPoint, (u) => [lerp(1.22, 1.17, u), lerp(1.245, 1.215, u)]), headOn);

  // Корма: фонарь на всю ширину, диффузор, выхлоп
  add(box(1.5, 0.15, 0.02), lampGlass, 0, 0.79, -2.135);
  const tails = [add(box(1.42, 0.028, 0.02), tailMat, 0, 0.815, -2.147)];
  both((s) => {
    tails.push(add(box(0.3, 0.05, 0.02), tailMat, s * 0.56, 0.765, -2.147));
    add(box(0.12, 0.035, 0.02), reverseMat, s * 0.32, 0.765, -2.147);
  });
  add(patch(-2.13, -2.0, 0.76, 0.9, 3, 2, 0.006), tailMat);
  add(box(0.52, 0.12, 0.012), new THREE.MeshLambertMaterial({ map: plateTexture() }), 0, 0.6, -2.139).rotation.y = Math.PI;
  add(box(1.36, 0.17, 0.05), black, 0, 0.42, -2.11);
  const diff = add(box(1.25, 0.03, 0.55), black, 0, 0.27, -1.98); diff.rotation.x = 0.32;
  for (let i = -3; i <= 3; i++) add(box(0.016, 0.13, 0.42), black, i * 0.17, 0.26, -2.02);
  const pipe = new THREE.CylinderGeometry(0.05, 0.05, 0.14, 16, 1, true); pipe.rotateX(Math.PI / 2);
  const pipeMat = metal.clone(); pipeMat.side = THREE.DoubleSide;
  for (const x of [-0.2, -0.075, 0.075, 0.2]) {
    if (Math.abs(x) > 0.1) continue;
    add(pipe, pipeMat, x, 0.42, -2.15);
    const c = add(new THREE.CircleGeometry(0.047, 16), dark, x, 0.42, -2.1); c.rotation.y = Math.PI;
  }
  both((s) => add(box(0.07, 0.05, 1.68), black, s * 0.865, 0.165, 0.05, body, true));

  // Кабина (скрывается в виде с капота)
  const cabin = new THREE.Group(); body.add(cabin);
  const czs = [...range(-1.74, -0.76, 12), ...range(-0.74, 0.12, 12), ...range(0.14, 1.0, 14)];
  const css = [0, 0.1, ...range(0.2, 0.9, 5), 1, 1.1, ...range(1.2, 2, 9)];
  const cab = loft(czs, css, cabinPoint, (z, s) => {
    if (s > 1.14) return z > 0.13 || z < -0.75 ? 1 : 0;
    if (s > 0.92 || s < 0.14) return 0;
    return z < -1.12 ? 0 : 1;
  });
  const cabMesh = new THREE.Mesh(cab, [paint, glass]);
  cabMesh.castShadow = true; cabin.add(cabMesh);
  add(patch(-0.5, -0.42, 0.14, 0.93, 1, 5, 0.004, cabinPoint), black, 0, 0, 0, cabin); // стойка B
  const wiper = add(box(0.62, 0.012, 0.018), black, 0.18, 0.955, 0.93, cabin); wiper.rotation.z = 0.05;
  both((s) => {
    const arm = add(box(0.17, 0.022, 0.05), black, s * 0.82, 0.915, 0.6, cabin); arm.rotation.z = s * 0.25;
    const m = add(new THREE.SphereGeometry(1, 16, 10), paint, s * 0.955, 0.965, 0.59, cabin, true); m.scale.set(0.105, 0.066, 0.06);
    const g = add(new THREE.CircleGeometry(1, 20), glass, s * 0.955, 0.965, 0.556, cabin); g.scale.set(0.09, 0.054, 1); g.rotation.y = Math.PI;
  });

  // Антикрыло
  const foil = new THREE.Shape();
  foil.moveTo(0.15, 0); foil.quadraticCurveTo(0.12, 0.035, 0, 0.028); foil.lineTo(-0.17, 0.05); foil.lineTo(-0.17, 0.04); foil.quadraticCurveTo(0, 0, 0.15, 0);
  const wingGeo = new THREE.ExtrudeGeometry(foil, { depth: 1.62, bevelEnabled: false, curveSegments: 8 });
  wingGeo.translate(0, 0, -0.81); wingGeo.rotateY(-Math.PI / 2);
  add(wingGeo, black, 0, 1.2, -1.93, body, true);
  both((s) => {
    add(box(0.018, 0.17, 0.38), paint, s * 0.815, 1.2, -1.95, body, true);
    const st = add(box(0.022, 0.3, 0.11), black, s * 0.42, 1.08, -1.9, body, true); st.rotation.x = -0.16;
  });

  // Пятно тени под машиной (работает и без теней)
  const blob = shadowBlob(2.9, 5.4);
  root.add(blob);

  // Колёса: 0 ЛП, 1 ПП, 2 ЛЗ, 3 ПЗ
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bec4, metalness: 0.85, roughness: 0.3, envMap });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x26272a, roughness: 0.88, metalness: 0 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.45, metalness: 0.2, envMap });
  const wheels = [0, 1, 2, 3].map((i) => buildWheel(i, { rimMat, rubber, metal, dark, caliperMat }));
  wheels.forEach((w) => root.add(w.pivot));

  return {
    root, body, cabin, wheels, blob, paint, rimMat, tailMat, reverseMat,
    setRimStyle(n) { wheels.forEach((w) => w.styles.forEach((s, i) => { s.visible = i === n; })); },
  };
}

export function shadowBlob(w, l) {
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({
    map: canvasTexture(64, 128, (g, w, h) => {
      g.filter = 'blur(7px)'; g.fillStyle = 'rgba(0,0,0,.85)'; g.fillRect(13, 14, w - 26, h - 28);
    }), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03;
  return blob;
}

function patchBox(w, h) { return new THREE.BoxGeometry(w, h, 0.03); }

export function plateTexture(text = 'GR 2073') {
  return canvasTexture(256, 60, (g, w, h) => {
    g.fillStyle = '#f4f3ee'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1f4fa3'; g.fillRect(0, 0, 24, h);
    g.fillStyle = '#14181c'; g.font = '700 46px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2 + 12, h / 2 + 3);
  });
}

export function buildWheel(i, mats, R = CAR.wheelRadius, r = 0.25) {
  const front = i < 2, left = i % 2 === 0;
  const W = front ? 0.25 : 0.29, K = r / 0.25;
  const pivot = new THREE.Group();      // поворот руля и положение
  const camber = new THREE.Group();     // развал
  const flip = new THREE.Group();       // внешняя сторона колеса — всегда +X внутри этой группы
  flip.rotation.y = left ? 0 : Math.PI;
  pivot.add(camber); camber.add(flip);
  const spin = new THREE.Group(); flip.add(spin);

  const h = W / 2;
  const prof = [[r - 0.01, -h + 0.02], [r + 0.03, -h], [R - 0.025, -h + 0.004], [R, -h + 0.035], [R, h - 0.035], [R - 0.025, h - 0.004], [r + 0.03, h], [r - 0.01, h - 0.02]];
  const tireGeo = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 32);
  tireGeo.rotateZ(-Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.rubber); tire.castShadow = true; spin.add(tire);

  const barrel = new THREE.CylinderGeometry(r - 0.004, r - 0.02, W - 0.05, 28, 1, true); barrel.rotateZ(Math.PI / 2);
  const bm = mats.dark.clone(); bm.color.set(0x1b1d20);
  spin.add(new THREE.Mesh(barrel, bm));
  const lip = new THREE.TorusGeometry(r - 0.006, 0.012, 8, 36); lip.rotateY(Math.PI / 2); lip.translate(h - 0.02, 0, 0);
  spin.add(new THREE.Mesh(lip, mats.rimMat));

  // Тормозной диск и суппорт
  const discMat = new THREE.MeshStandardMaterial({ color: 0x8d9296, metalness: 0.9, roughness: 0.35, emissive: 0xff3a08, emissiveIntensity: 0, envMap: mats.metal.envMap });
  const disc = new THREE.CylinderGeometry(0.185 * K, 0.185 * K, 0.028, 28); disc.rotateZ(Math.PI / 2);
  const dm = new THREE.Mesh(disc, discMat); dm.position.x = -0.02; spin.add(dm);
  const hat = new THREE.CylinderGeometry(0.075, 0.09, 0.07, 16); hat.rotateZ(Math.PI / 2);
  const hm = new THREE.Mesh(hat, mats.metal); hm.position.x = 0.015; spin.add(hm);
  const cal = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.2, 0.085), mats.caliperMat);
  cal.position.set(-0.012, 0.03, (front ? -0.155 : 0.155) * (left ? 1 : -1)); flip.add(cal);

  // Диски трёх рисунков
  const face = h - 0.045;
  const spokes = (n, w, twin) => {
    const g = new THREE.Group();
    for (let k = 0; k < n; k++) {
      for (const t of twin ? [-1, 1] : [0]) {
        const a = (k / n) * Math.PI * 2 + t * 0.13;
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.225, w), mats.rimMat);
        const holder = new THREE.Group();
        s.position.set(face - 0.012, 0.135, 0); s.rotation.z = -0.1;
        holder.rotation.x = a; holder.add(s); g.add(holder);
      }
    }
    const hub = new THREE.CylinderGeometry(0.045, 0.062, 0.05, 20); hub.rotateZ(-Math.PI / 2);
    const m = new THREE.Mesh(hub, mats.rimMat); m.position.x = face - 0.012; g.add(m);
    return g;
  };
  const turbo = new THREE.Group();
  const holes = new THREE.Shape(); holes.absarc(0, 0, 0.238, 0, Math.PI * 2);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2, p = new THREE.Path();
    const pt = (rad, da) => [Math.cos(a + da) * rad, Math.sin(a + da) * rad];
    p.moveTo(...pt(0.13, 0)); p.lineTo(...pt(0.215, 0.1)); p.lineTo(...pt(0.215, 0.3)); p.lineTo(...pt(0.13, 0.16)); holes.holes.push(p);
  }
  const tg = new THREE.ExtrudeGeometry(holes, { depth: 0.018, bevelEnabled: false, curveSegments: 32 }); tg.rotateY(Math.PI / 2);
  const tm = new THREE.Mesh(tg, mats.rimMat); tm.position.x = face - 0.012; turbo.add(tm);
  const styles = [spokes(5, 0.036, true), spokes(10, 0.026, false), turbo];
  styles.forEach((s) => { s.scale.set(1, K, K); spin.add(s); });
  return { pivot, camber, spin, styles, discMat, front, left, side: left ? 1 : -1 };
}
