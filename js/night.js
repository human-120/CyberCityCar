// Ночь: небо, отражения для лака, свет на машине, зеркало мокрого асфальта и свечение.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { damp, mulberry } from './util.js';

const skyMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir); float h = max(d.y, 0.0);
      vec3 c = mix(vec3(0.082,0.020,0.082), vec3(0.030,0.011,0.060), smoothstep(0.0, 0.16, h));
      c = mix(c, vec3(0.0035,0.0035,0.016), smoothstep(0.12, 0.7, h));
      c = mix(vec3(0.052,0.015,0.066), c, smoothstep(-0.02, 0.05, d.y));
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

export class Night {
  constructor(scene, renderer, city) {
    this.scene = scene; this.renderer = renderer; this.city = city;
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(2300, 24, 16), skyMaterial());
    this.dome.frustumCulled = false; this.dome.renderOrder = -10; scene.add(this.dome);
    this.hemi = new THREE.HemisphereLight(0x8a7bd8, 0x2a1838, 0.55);
    this.key = new THREE.DirectionalLight(0xffffff, 1); this.key.position.set(0.25, 1, 0.15);
    scene.add(this.hemi, this.key, this.key.target);
    this.envMap = this.buildEnv();
    this.col = new THREE.Color(); this.cur = new THREE.Color(0.5, 0.4, 0.6);
    // Зеркало
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.vcam = new THREE.PerspectiveCamera(); this.plane = new THREE.Plane(); this.v = new THREE.Vector3(); this.q4 = new THREE.Vector4();
  }

  // Карта отражений: тёмный город с неоновыми полосами
  buildEnv() {
    const s = new THREE.Scene(), rnd = mulberry(9), B = new THREE.BoxGeometry(1, 1, 1);
    s.add(new THREE.Mesh(new THREE.SphereGeometry(80, 24, 16), skyMaterial()));
    const g = new THREE.Mesh(new THREE.CircleGeometry(79, 24), new THREE.MeshBasicMaterial({ color: 0x0d0b12 })); g.rotation.x = -Math.PI / 2; g.position.y = -1.5; s.add(g);
    const cols = [[1, 0.05, 0.4], [0, 0.65, 1], [0.45, 0.08, 1], [1, 0.3, 0.03], [1, 0.85, 0.6]];
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2, r = 30 + rnd() * 18, h = 10 + rnd() * 26, w = 6 + rnd() * 4;
      const b = new THREE.Mesh(B, new THREE.MeshBasicMaterial({ color: 0x0b0a10 })); b.position.set(Math.cos(a) * r, h / 2 - 1.5, Math.sin(a) * r); b.scale.set(w, h, w); b.rotation.y = -a; s.add(b);
      const c = cols[i % 5], k = 3 + rnd() * 5, n = new THREE.Mesh(B, new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0] * k, c[1] * k, c[2] * k) }));
      if (i % 2) { n.position.set(Math.cos(a) * (r - w / 2 - 0.4), h * rnd() * 0.7 + 2, Math.sin(a) * (r - w / 2 - 0.4)); n.scale.set(0.3, 0.7, w); } else { n.position.set(Math.cos(a) * (r - w / 2 - 0.4), h / 2, Math.sin(a) * (r - w / 2 - 0.4)); n.scale.set(0.3, h * 0.8, 0.6); }
      n.rotation.y = -a; s.add(n);
    }
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 6, 4.8) });
    for (const x of [-9, 9]) for (const z of [-24, 0, 24]) { const p = new THREE.Mesh(B, lamp); p.position.set(x, 9, z); p.scale.set(3, 0.3, 0.8); s.add(p); }
    const gen = new THREE.PMREMGenerator(this.renderer), map = gen.fromScene(s, 0.015).texture; gen.dispose(); return map;
  }

  setQuality(q) {
    this.q = q; this.city.u.reflOn.value = q.reflect > 0 ? 1 : 0;
    this.composer?.dispose(); this.composer = null;
    if (!q.reflect) this.city.u.refl.value = this.city.black;
  }
  resize(w, h, cam) {
    this.w = w; this.h = h; this.cam = cam; const pr = this.renderer.getPixelRatio();
    if (this.q.reflect) this.rt.setSize(Math.max(4, Math.round(w * pr * this.q.reflect)), Math.max(4, Math.round(h * pr * this.q.reflect)));
    if (!this.q.bloom) return;
    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
      this.composer.addPass(new RenderPass(this.scene, cam)); 
      const bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.2, 0.5, 1.1), size = bloom.setSize.bind(bloom);
      bloom.setSize = (a, b) => size(a / 2, b / 2);      // размытому свечению хватает четверти пикселей
      this.composer.addPass(bloom); this.composer.addPass(new OutputPass());
    }
    this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
  }

  // Отражённый кадр относительно земли или полотна эстакады
  mirror(cam, y) {
    const c = this.vcam, U = this.city.u, e = cam.matrixWorld.elements; if (cam.position.y <= y + 0.05) return;
    const pos = this.v.set(cam.position.x, 2 * y - cam.position.y, cam.position.z);
    c.position.copy(pos); c.up.set(e[4], -e[5], e[6]); c.lookAt(pos.x - e[8], pos.y + e[9], pos.z - e[10]);
    c.near = cam.near; c.far = cam.far; c.updateMatrixWorld(); c.projectionMatrix.copy(cam.projectionMatrix); c.projectionMatrix.elements[8] *= -1;
    U.reflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse); U.reflY.value = y;
    // Ближняя плоскость отсечения совпадает с зеркалом: из-под земли ничего не попадает в кадр
    this.plane.setComponents(0, 1, 0, -(y + 0.02)).applyMatrix4(c.matrixWorldInverse);
    const cp = this.q4.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant), p = c.projectionMatrix.elements;
    const qx = (Math.sign(cp.x) + p[8]) / p[0], qy = (Math.sign(cp.y) + p[9]) / p[5], qw = (1 + p[10]) / p[14]; cp.multiplyScalar(2 / (cp.x * qx + cp.y * qy - cp.z + cp.w * qw));
    p[2] = cp.x; p[6] = cp.y; p[10] = cp.z + 1; p[14] = cp.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const on = U.reflOn.value, tex = U.refl.value; U.refl.value = this.city.black; U.reflOn.value = 0;
    for (const m of this.city.floor) m.visible = false; const hide = this.hide || []; for (const o of hide) o.visible = false;
    const auto = this.renderer.info.autoReset; this.renderer.setRenderTarget(this.rt); this.renderer.clear(); this.renderer.render(this.scene, c); this.renderer.setRenderTarget(null);
    for (const m of this.city.floor) m.visible = true; for (const o of hide) o.visible = true;
    U.refl.value = this.rt.texture; U.reflOn.value = on; this.renderer.info.autoReset = auto; void tex;
  }

  update(cam, car, dt) {
    this.dome.position.copy(cam.position); this.dome.scale.setScalar((cam.far * 0.92) / 2300);
    const V = car.view, U = this.city.u, s = Math.sin(V.yaw), c = Math.cos(V.yaw);
    U.headDir.value.set(s, 0, c); const nose = car.P.halfLength - 0.25; U.headPos.value.set(V.pos.x + s * nose, V.pos.y + (car.P.lampY || 0.62), V.pos.z + c * nose);
    this.city.lightAt(V.pos.x, V.pos.y, V.pos.z, this.col); for (const k of ['r', 'g', 'b']) this.cur[k] = damp(this.cur[k], this.col[k], 7, dt);
    const m = Math.max(this.cur.r, this.cur.g, this.cur.b, 0.05); this.key.color.setRGB(this.cur.r / m, this.cur.g / m, this.cur.b / m); this.key.intensity = Math.min(3.2, 0.35 + m * 1.6);
    this.level = this.level === undefined ? m : damp(this.level, m, 7, dt);
  }
  render(cam, carY) {
    cam.updateMatrixWorld();
    if (this.q.reflect) this.mirror(cam, carY > 5 ? 10 : 0);
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, cam);
  }
}
