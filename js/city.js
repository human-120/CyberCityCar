// Город: загрузка assets/city, рисование кусками, высота полотна и стены для физики.
import * as THREE from 'three';
import { clamp } from './util.js';

const DIR = 'assets/city/';
const DCELL = 12, SCELL = 8;       // шаг сеток поиска: полотно и стены, м
const key = (x, z, c) => (Math.floor(x / c) + 4096) * 8192 + Math.floor(z / c) + 4096;

// ---------- Загрузка ----------
export async function loadCity(onProgress) {
  const get = async (f) => { const r = await fetch(DIR + f); if (!r.ok) throw new Error(`нет файла ${DIR + f}`); return r; };
  const man = await (await get('city.json')).json();
  const res = await get('city.bin'), total = +res.headers.get('content-length') || 22e6;
  const parts = []; let got = 0;
  for (const rd = res.body.getReader(); ;) {
    const { done, value } = await rd.read(); if (done) break;
    parts.push(value); got += value.length; onProgress(Math.min(0.8, (got / total) * 0.8));
  }
  const bin = new Uint8Array(got); let o = 0;
  for (const p of parts) { bin.set(p, o); o += p.length; }
  const names = ['light0.png', 'light1.png', 'map.png', 'mapclass.png', 'shops_emit.jpg', 'shops_base.jpg', 'asphalt_base.jpg', 'asphalt_orm.jpg', 'tiles_base.jpg', 'tiles_orm.jpg', 'water_nrm.jpg',
    'signs_v.jpg', 'signs_h.jpg', 'ads_l.jpg', 'ads_p.jpg', ...[0, 1, 2, 3, 4, 5].flatMap((i) => [`win${i}_emit.jpg`, `win${i}_base.jpg`])];
  const img = {}; let n = 0;
  await Promise.all(names.map(async (f) => {
    const im = new Image(); im.src = DIR + f; await im.decode();
    img[f.split('.')[0]] = im; onProgress(0.8 + 0.2 * (++n / names.length));
  }));
  return { man, bin: bin.buffer, img };
}

function texture(im, { srgb = false, repeat = false, aniso = 8 } = {}) {
  const t = new THREE.Texture(im);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}
// Несколько картинок одного размера — один массив текстур, один draw call
function textureArray(images, size, repeat) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true }), data = new Uint8Array(size * size * 4 * images.length);
  g.translate(0, size); g.scale(1, -1);
  images.forEach((im, i) => { g.drawImage(im, 0, 0, size, size); data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4); });
  const t = new THREE.DataArrayTexture(data, size, size, images.length);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

// ---------- Шейдеры ----------
const VERT = `
  attribute vec4 tint; varying vec3 vP; varying vec2 vUv2; varying vec4 vTint;
  void main(){
    vec4 p = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    p = modelMatrix * p; vP = p.xyz; vTint = tint;
    #ifdef HAS_UV
      vUv2 = uv;
    #endif
    gl_Position = projectionMatrix * viewMatrix * p;
  }`;
const COMMON = `
  varying vec3 vP; varying vec2 vUv2; varying vec4 vTint;
  uniform sampler2D lm0, lm1; uniform float lmMax, halfSize, fogDen, time, headOn, reflY, reflOn, neonK;
  uniform vec3 fogCol, ambient, headPos, headDir;
  uniform sampler2D refl; uniform mat4 reflMat;
  vec3 baked(vec3 p){
    vec2 uv = vec2(p.x, -p.z) / (2.0 * halfSize) + 0.5;
    vec3 a = texture2D(lm0, uv).rgb, c = a * a * lmMax * exp(-max(p.y, 0.0) / 7.0);
    if (p.y > 8.5) { vec3 b = texture2D(lm1, uv).rgb; c += b * b * lmMax * exp(-abs(p.y - 10.0) / 6.0); }
    return c;
  }
  vec3 heads(vec3 p){
    vec3 d = p - headPos; float al = dot(d.xz, headDir.xz), la = abs(d.x * headDir.z - d.z * headDir.x);
    float cone = smoothstep(0.55, 0.05, max(0.0, la - 0.75) / max(al, 0.1)) * smoothstep(0.2, 4.0, al);
    float up = smoothstep(0.9 + al * 0.10, 0.1 + al * 0.02, d.y) * smoothstep(-4.0, -1.0, d.y);
    return vec3(1.0, 0.93, 0.82) * headOn * cone * up * 2.6 / (1.0 + al * al * 0.0035);
  }
  vec3 fogged(vec3 c){ float d = distance(vP, cameraPosition) * fogDen; return mix(fogCol, c, exp(-d * d)); }
  vec3 mirrored(vec3 p, float rough, vec2 wob){
    vec4 q = reflMat * vec4(p.x, reflY, p.z, 1.0); vec2 uv = q.xy / q.w + wob;
    float lod = rough * 6.5, sp = rough * 0.075; vec3 c = vec3(0.0);
    for (int i = -2; i <= 2; i++) c += min(textureLod(refl, uv + vec2(0.0, float(i) * sp), lod).rgb, vec3(6.0)) * (i == 0 ? 0.32 : 0.17);
    return c * reflOn * smoothstep(0.5, 0.16, abs(p.y - reflY));
  }
  float fres(vec3 n){ return 0.03 + 0.97 * pow(1.0 - clamp(dot(normalize(cameraPosition - vP), n), 0.0, 1.0), 5.0); }
`;
const OUT = `
  gl_FragColor = vec4(fogged(c), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const FRAG = {
  solid: `void main(){ float alpha = 1.0; vec3 b = vTint.rgb * vTint.rgb; float g = vTint.a * 16.0; vec3 c;
    if (g > 0.5) c = b * g * neonK; else {
      vec3 n = normalize(cross(dFdx(vP), dFdy(vP))), v = normalize(cameraPosition - vP); if (dot(n, v) < 0.0) n = -n;
      if (n.y > 0.9 && vP.y > -0.03 && vP.y < -0.004) discard;      // бетон мостов прямо под асфальтом
      vec3 L = baked(vP) * (0.45 + 0.55 * max(n.y, 0.0) + 0.12 * n.x) + ambient * (0.7 + 0.3 * n.y) + heads(vP) * abs(dot(n, headDir));
      c = b * L + fogCol * 0.35 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
    }`,
  win: `uniform sampler2DArray winE, winB; uniform float power[6];
    void main(){ float alpha = 1.0; float l = floor(vTint.r * 255.0 + 0.5);
      vec3 n = normalize(cross(dFdx(vP), dFdy(vP))), v = normalize(cameraPosition - vP); if (dot(n, v) < 0.0) n = -n;
      vec3 b = texture(winB, vec3(vUv2, l)).rgb;
      vec3 c = b * (baked(vP) * 0.6 + ambient + heads(vP)) + texture(winE, vec3(vUv2, l)).rgb * power[int(l)] + fogCol * 0.5 * pow(1.0 - max(dot(n, v), 0.0), 4.0);`,
  shop: `uniform sampler2D emitT, baseT; uniform float pow1;
    void main(){ float alpha = 1.0; vec3 c = texture2D(baseT, vUv2).rgb * (baked(vP) * 0.6 + ambient + heads(vP)) + texture2D(emitT, vUv2).rgb * pow1;`,
  sign: `uniform sampler2DArray signT; uniform float power[4];
    void main(){ float alpha = 1.0; float l = floor(vTint.r * 255.0 + 0.5); vec3 c = texture(signT, vec3(vUv2, l)).rgb * power[int(l)];`,
  road: `uniform sampler2D baseT, ormT;
    void main(){ float alpha = 1.0; float ro = texture2D(ormT, vUv2).g; vec3 b = texture2D(baseT, vUv2).rgb;
      vec3 c = b * (baked(vP) + ambient + heads(vP) * 0.8);
      float f = fres(vec3(0.0, 1.0, 0.0)), wet = smoothstep(0.42, 0.08, ro);
      c += mirrored(vP, ro, (b.rg - 0.06) * 0.05 * ro) * mix(f * 0.55 + 0.02, f * 0.85 + 0.14, wet);`,
  tile: `uniform sampler2D baseT, ormT;
    void main(){ float alpha = 1.0; float ro = texture2D(ormT, vUv2).g; vec3 b = texture2D(baseT, vUv2).rgb;
      vec3 c = b * (baked(vP) + ambient + heads(vP) * 0.8) + mirrored(vP, clamp(ro, 0.2, 0.6), vec2(0.0)) * (fres(vec3(0.0, 1.0, 0.0)) * 0.4 + 0.02);`,
  water: `uniform sampler2D nrmT;
    void main(){ float alpha = 1.0; vec2 q = vec2(vP.x, vP.z) / 14.0;
      vec3 n = texture2D(nrmT, q + vec2(time * 0.012, time * 0.007)).rgb + texture2D(nrmT, q * 1.7 - vec2(time * 0.010, time * 0.016)).rgb - 1.0;
      vec4 r = reflMat * vec4(vP.x, reflY, vP.z, 1.0);
      vec3 m = textureLod(refl, r.xy / r.w + n.xy * vec2(0.035, 0.09), 1.5).rgb * reflOn;
      float f = fres(normalize(vec3(n.x * 0.25, 1.0, n.y * 0.25)));
      vec3 c = vec3(0.004, 0.009, 0.016) + min(m, vec3(5.0)) * (0.10 + 0.75 * f) + fogCol * f * 0.7 + baked(vec3(vP.x, 0.0, vP.z)) * 0.02 * (1.0 + n.x * 2.0);`,
  holo: `void main(){ vec3 b = vTint.rgb * vTint.rgb; float alpha = vTint.a * (0.82 + 0.18 * sin(vP.y * 9.0 - time * 5.0)); vec3 c = b * 1.4;`,
};
const PO = { road: [2, 6], tile: [2, 6], win: [1, 3], shop: [1, 3], sign: [-1, -4] };

export class City {
  constructor(scene, data) {
    const { man, bin, img } = data, f32 = (o, n) => new Float32Array(bin, o, n);
    this.man = man; this.map = img.map; this.classImage = img.mapclass; this.view = 2200; this.half = man.half; this.scene = scene;
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
    this.black = black;
    this.u = {
      lm0: { value: texture(img.light0) }, lm1: { value: texture(img.light1) }, lmMax: { value: man.lightMax }, halfSize: { value: man.half },
      fogCol: { value: new THREE.Color(0.052, 0.015, 0.066) }, fogDen: { value: 0.00092 }, ambient: { value: new THREE.Color(0.14, 0.09, 0.24) }, time: { value: 0 },
      headPos: { value: new THREE.Vector3() }, headDir: { value: new THREE.Vector3(0, 0, 1) }, headOn: { value: 1 },
      refl: { value: black }, reflMat: { value: new THREE.Matrix4() }, reflY: { value: 0 }, reflOn: { value: 0 }, neonK: { value: 1 },
    };
    const S = man.strength, big = Math.min(2048, img.win0_emit.width), rep = { srgb: true, repeat: true };
    const extra = {
      win: { winE: { value: textureArray([0, 1, 2, 3, 4, 5].map((i) => img[`win${i}_emit`]), big, true) }, winB: { value: textureArray([0, 1, 2, 3, 4, 5].map((i) => img[`win${i}_base`]), 512, true) }, power: { value: [0, 1, 2, 3, 4, 5].map((i) => S[`win${i}`] ?? 2.4) } },
      shop: { emitT: { value: texture(img.shops_emit, { srgb: true }) }, baseT: { value: texture(img.shops_base, { srgb: true }) }, pow1: { value: S.shop ?? 1.7 } },
      sign: { signT: { value: textureArray(['signs_v', 'signs_h', 'ads_l', 'ads_p'].map((k) => img[k]), 2048, false) }, power: { value: ['signs_v', 'signs_h', 'ads_l', 'ads_p'].map((k) => S[k] ?? 2) } },
      road: { baseT: { value: texture(img.asphalt_base, rep) }, ormT: { value: texture(img.asphalt_orm, { repeat: true }) } },
      tile: { baseT: { value: texture(img.tiles_base, rep) }, ormT: { value: texture(img.tiles_orm, { repeat: true }) } },
      water: { nrmT: { value: texture(img.water_nrm, { repeat: true }) } },
    };
    this.mats = {};
    for (const k in FRAG) {
      const po = PO[k];
      this.mats[k] = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: COMMON + FRAG[k] + OUT, uniforms: { ...this.u, ...extra[k] }, side: THREE.DoubleSide,
        defines: ['win', 'shop', 'sign', 'road', 'tile'].includes(k) ? { HAS_UV: 1 } : {}, transparent: k === 'holo', depthWrite: k !== 'holo',
        ...(po ? { polygonOffset: true, polygonOffsetFactor: po[0], polygonOffsetUnits: po[1] } : {}),
      });
    }

    // В Blender вверх смотрит Z, в игре — Y: вся сцена города лежит в повёрнутой группе
    this.group = new THREE.Group(); this.group.rotation.x = -Math.PI / 2; scene.add(this.group);
    this.floor = [];
    for (const d of man.draw) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(f32(d.pos, d.nv * 3), 3));
      g.setAttribute('tint', new THREE.BufferAttribute(new Uint8Array(bin, d.col, d.nv * 4), 4, true));
      if (d.uv !== undefined) g.setAttribute('uv', new THREE.BufferAttribute(f32(d.uv, d.nv * 2), 2));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, d.idx, d.ni), 1)); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.mats[d.cls]); m.matrixAutoUpdate = false; if (d.cls === 'holo') m.renderOrder = 3;
      this.group.add(m);
      if (d.cls === 'road' || d.cls === 'tile' || d.cls === 'water') this.floor.push(m);
    }
    this.props = man.props.map((p) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(f32(p.pos, p.nv * 3), 3));
      g.setAttribute('tint', new THREE.BufferAttribute(new Uint8Array(bin, p.col, p.nv * 4), 4, true));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, p.idx, p.ni), 1));
      const mesh = new THREE.InstancedMesh(g, this.mats.solid, p.n), src = f32(p.mats, p.n * 16);
      mesh.frustumCulled = false; mesh.count = p.moving ? p.n : 0; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(mesh);
      if (p.moving) mesh.instanceMatrix.array.set(src);
      const train = p.name.startsWith('Поезд');
      return { mesh, src, n: p.n, moving: p.moving, far: clamp(p.r * 90, 140, 900), speed: train ? 19 : 0, wrap: train ? 1080 : 900 };
    });
    this.propScale = 1;
    this.buildPhysics(f32(man.drive.o, man.drive.n * 10), man.drive.n, f32(man.segs.o, man.segs.n * 8), man.segs.n);
    this.lightCpu(img.light0, img.light1);
  }

  // ---------- Физика: полотно и стены ----------
  buildPhysics(D, dn, S, sn) {
    // треугольники полотна: x, z, высота в осях игры
    this.D = D; this.S = S; this.dg = new Map(); this.sg = new Map();
    const add = (m, k, i) => { const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); };
    for (let i = 0; i < dn; i++) {
      const o = i * 10, xs = [D[o + 1], D[o + 4], D[o + 7]], zs = [-D[o + 2], -D[o + 5], -D[o + 8]];
      const x0 = Math.floor(Math.min(...xs) / DCELL), x1 = Math.floor(Math.max(...xs) / DCELL), z0 = Math.floor(Math.min(...zs) / DCELL), z1 = Math.floor(Math.max(...zs) / DCELL);
      for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) if (this.triHitsCell(xs, zs, a, b)) add(this.dg, (a + 4096) * 8192 + b + 4096, i);
    }
    // стены: ax, az, bx, bz, низ, верх, нормаль
    for (let i = 0; i < sn; i++) {
      const o = i * 8; S[o + 1] *= -1; S[o + 3] *= -1; S[o + 7] *= -1;
      const L = Math.hypot(S[o + 2] - S[o], S[o + 3] - S[o + 1]), n = Math.max(1, Math.ceil(L / (SCELL * 0.5))); let last = -1;
      for (let k = 0; k <= n; k++) { const q = key(S[o] + ((S[o + 2] - S[o]) * k) / n, S[o + 1] + ((S[o + 3] - S[o + 1]) * k) / n, SCELL); if (q !== last) { add(this.sg, q, i); last = q; } }
    }
  }
  triHitsCell(xs, zs, a, b) {
    const x0 = a * DCELL, x1 = x0 + DCELL, z0 = b * DCELL, z1 = z0 + DCELL;
    const w = (xs[1] - xs[0]) * (zs[2] - zs[0]) - (xs[2] - xs[0]) * (zs[1] - zs[0]) > 0 ? 1 : -1;
    for (let i = 0; i < 3; i++) {   // отсекаем клетки, целиком лежащие снаружи одного из рёбер
      const j = (i + 1) % 3, ex = xs[j] - xs[i], ez = zs[j] - zs[i]; let out = true;
      for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) if ((ex * (z - zs[i]) - ez * (x - xs[i])) * w >= -1e-3) { out = false; break; }
      if (out) return false;
    }
    return true;
  }
  // Самое высокое полотно под точкой не выше ref + 0,6 м; -100 — опоры нет
  height(x, z, ref) {
    const l = this.dg.get(key(x, z, DCELL)); let best = -100; this.kind = 0;
    if (l) for (const i of l) {
      const D = this.D, o = i * 10, ax = D[o + 1], az = -D[o + 2], bx = D[o + 4], bz = -D[o + 5], cx = D[o + 7], cz = -D[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      const h = u * D[o + 3] + v * D[o + 6] + (1 - u - v) * D[o + 9];
      if (h <= ref + 0.6 && h > best) { best = h; this.kind = D[o]; }
    }
    return best;
  }
  sample(x, z, ref, out) {
    const h = this.height(x, z, ref), tile = this.kind === 1; let s = h, n = 1;
    if (h > -50) for (const [a, b] of [[0.24, 0], [-0.24, 0], [0, 0.24], [0, -0.24]]) { const q = this.height(x + a, z + b, ref); if (q > -50) { s += q; n++; } }   // бордюр превращается в короткий скат
    out.h = h > -50 ? s / n : -100; out.surface = tile ? 'curb' : 'asphalt';
    out.bump = tile ? 0.005 * Math.sin(x * 6.1) * Math.sin(z * 6.3) : 0.003 * Math.sin(x * 1.3 + z * 0.7) + 0.003 * Math.sin(z * 1.9 - x * 0.4);
    return out;
  }
  // Самое глубокое касание круга со стенами: { pen, nx, nz, px, pz } или null.
  // Стены твёрдые с обеих сторон, поэтому сквозь дома с проёмами можно ездить и изнутри они тоже держат
  touch(x, z, r, y) {
    const S = this.S; let best = null; const seen = new Set();
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const l = this.sg.get(key(x + a * SCELL, z + b * SCELL, SCELL)); if (!l) continue;
      for (const i of l) {
        if (seen.has(i)) continue; seen.add(i);
        const o = i * 8; if (S[o + 4] > y + 1.1 || S[o + 5] < y + 0.34) continue;
        const ax = S[o], az = S[o + 1], sx = S[o + 2] - ax, sz = S[o + 3] - az;
        const t = clamp(((x - ax) * sx + (z - az) * sz) / (sx * sx + sz * sz), 0, 1), px = ax + sx * t, pz = az + sz * t, d = Math.hypot(x - px, z - pz);
        if (d < r && (!best || r - d > best.pen)) best = d > 1e-4 ? { pen: r - d, nx: (x - px) / d, nz: (z - pz) / d, px, pz } : { pen: r, nx: S[o + 6], nz: S[o + 7], px, pz };
      }
    }
    return best;
  }
  // Доля пути от точки до точки, свободная от стен на высоте y (для камеры)
  clear(x0, z0, x1, z1, y) {
    const S = this.S, L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 3), seen = new Set(); let f = 1;
    for (let k = 0; k <= n; k++) for (const [a, b] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const l = this.sg.get(key(x0 + ((x1 - x0) * k) / n + a, z0 + ((z1 - z0) * k) / n + b, SCELL)); if (!l) continue;
      for (const i of l) {
        if (seen.has(i)) continue; seen.add(i); const o = i * 8; if (S[o + 4] > y + 0.3 || S[o + 5] < y + 0.1) continue;
        const dx = x1 - x0, dz = z1 - z0, ex = S[o + 2] - S[o], ez = S[o + 3] - S[o + 1], d = dx * ez - dz * ex; if (Math.abs(d) < 1e-9) continue;
        const t = ((S[o] - x0) * ez - (S[o + 1] - z0) * ex) / d, u = ((S[o] - x0) * dz - (S[o + 1] - z0) * dx) / d;
        if (t > 0 && t < f && u >= 0 && u <= 1) f = t;
      }
    }
    return f;
  }

  // Копия карты света для процессора: чем подсветить машину и дым
  lightCpu(...ims) {
    this.lc = ims.map((im) => { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, 512, 512); return g.getImageData(0, 0, 512, 512).data; });
  }
  lightAt(x, y, z, out) {
    const i = clamp(Math.floor(((x + this.half) / (2 * this.half)) * 512), 0, 511), j = clamp(Math.floor(((z + this.half) / (2 * this.half)) * 512), 0, 511), d = this.lc[y > 8 ? 1 : 0], o = (j * 512 + i) * 4, k = this.man.lightMax / 65025;
    return out.setRGB(d[o] ** 2 * k, d[o + 1] ** 2 * k, d[o + 2] ** 2 * k);
  }

  // Дальность прорисовки: дальше неё всё растворяется в дымке и не рисуется
  setView(d) { this.view = d; this.u.fogDen.value = 2.02 / d; this.dirty = true; }
  setQuality(q) { this.propScale = q.props; this.dirty = true; this.u.neonK.value = q.bloom ? 1 : 0.3; }

  // Мелочи рисуем только вблизи; аэрокары и поезда едут
  update(cam, dt, tick) {
    this.u.time.value += dt;
    const cx = cam.x, cy = -cam.z;
    this.props.forEach((p, k) => {
      const a = p.mesh.instanceMatrix.array;
      if (p.moving) {
        for (let i = 0; i < p.n; i++) {
          const o = i * 16, l = Math.hypot(a[o + 4], a[o + 5]) || 1, v = (p.speed || 16 + (i % 7) * 2.5) * dt;
          a[o + 12] += (a[o + 4] / l) * v; a[o + 13] += (a[o + 5] / l) * v;
          for (const q of [12, 13]) if (Math.abs(a[o + q]) > p.wrap) a[o + q] -= Math.sign(a[o + q]) * p.wrap * 2;
        }
        p.mesh.instanceMatrix.needsUpdate = true;
      } else if (this.dirty || (tick + k) % 12 === 0) {
        const far = Math.min(p.far * this.propScale, this.view) ** 2; let n = 0;
        for (let i = 0; i < p.n; i++) {
          const o = i * 16; if ((p.src[o + 12] - cx) ** 2 + (p.src[o + 13] - cy) ** 2 > far) continue;
          for (let q = 0; q < 16; q++) a[n * 16 + q] = p.src[o + q];
          n++;
        }
        p.mesh.count = n; p.mesh.visible = n > 0; p.mesh.instanceMatrix.needsUpdate = true;
      }
    });
    this.dirty = false;
  }
}
