// Камеры: облёт в меню, гараж, погоня (3-е лицо) и капот (1-е лицо).
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep, wrapAngle } from './util.js';

const UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  constructor(track) {
    this.track = track;
    this.cam = new THREE.PerspectiveCamera(55, 1, 0.25, 2700);
    this.mode = 'menu';          // menu | garage | chase | hood
    this.view = 'chase';         // выбранный игроком вид в гонке
    this.t = 0; this.shot = 0; this.shotT = 0;
    this.dir = 0; this.dist = 6; this.y = 0; this.shake = 0; this.fov = 55;
    this.orbit = 0.7; this.orbitPitch = 0.16; this.dragging = false;
    this.offX = 0; this.offY = 0; this.zoom = 1;
    this.flyIdx = 300;
    this.look = new THREE.Vector3();
    this.tmp = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(0, 0, 0, 'YXZ');
    this.onCut = null;
    this.panel = 430;            // ширина панели гаража, px
  }

  resize(w, h) { this.w = w; this.h = h; this.cam.aspect = w / h; this.applyOffset(); }

  applyOffset() {
    if (Math.abs(this.offX) + Math.abs(this.offY) > 0.002) this.cam.setViewOffset(this.w, this.h, this.offX * this.w, this.offY * this.h, this.w, this.h);
    else this.cam.clearViewOffset();
    this.cam.updateProjectionMatrix();
  }

  setView(d) { this.far = d; this.cam.far = d * 1.06; this.cam.updateProjectionMatrix(); }

  setMode(mode) {
    if (mode === 'race') mode = this.view;
    if (this.mode !== mode && (mode === 'chase' || mode === 'hood')) this.snap = true;
    if (mode === 'menu' && this.mode !== 'menu') { this.shot = 0; this.shotT = 0; }
    this.mode = mode;
  }

  toggle() {
    this.view = this.view === 'chase' ? 'hood' : 'chase';
    if (this.mode === 'chase' || this.mode === 'hood') this.setMode(this.view);
    return this.view;
  }

  get hidesCabin() { return this.mode === 'hood'; }

  drag(dx, dy) {
    this.orbit -= dx * 0.006;
    this.orbitPitch = clamp(this.orbitPitch + dy * 0.004, 0.03, 0.75);
  }

  hit(p) { this.shake = Math.max(this.shake, p); }

  update(dt, car) {
    this.t += dt;
    const V = car.view, cam = this.cam;
    let fov = 50, ox = 0, oy = 0;
    const portrait = this.w < this.h * 0.95, big = car.P.view || { dist: 0, up: 0, span: 5.4, mid: 0.55 };

    if (this.mode === 'menu') {
      this.shotT += dt;
      const len = this.shot % 2 ? 15 : 14;
      if (this.shotT > len - 0.45 && !this.cutting) { this.cutting = true; this.onCut?.(); }
      if (this.shotT > len) {
        this.shot++; if (this.shot % 4 === 3 && this.far < 900) this.shot++;      // панораме нужна дальность
        this.shotT = 0; this.cutting = false;
        if (this.shot % 4 === 1) this.flyIdx = Math.floor(this.track.n * ((this.shot * 0.29) % 1));
      }
      if (this.shot % 2 === 0) {
        const a = V.yaw + 0.55 + this.shotT * 0.16 + this.shot, r = (portrait ? 11.5 : 6.6) + big.dist * 1.2 - this.shotT * 0.05;
        cam.position.set(V.pos.x + Math.sin(a) * r, V.pos.y + 1.15 + this.shotT * 0.05, V.pos.z + Math.cos(a) * r);
        this.look.set(V.pos.x, V.pos.y + big.mid + 0.07, V.pos.z);
        fov = 42; ox = portrait ? 0 : -0.17; oy = portrait ? 0.22 : 0;
      } else if (this.shot % 4 === 1) {
        // Пролёт по маршруту на высоте кабины, под гирляндами и мостами
        const f = this.flyIdx + (this.shotT * 24) / this.track.step, i = Math.floor(f), k = f - i;
        const at = (q, h) => this.track.point(i + q, 0, h).lerp(this.track.point(i + q + 1, 0, h), k);
        cam.position.copy(at(0, 2.9));
        const target = at(14, 3.6);
        if (this.shotT <= dt * 1.5) this.look.copy(target);
        this.look.lerp(target, 1 - Math.exp(-3 * dt));
        fov = 58;
      } else {
        // Панорама вокруг главной башни
        const a = 0.6 + this.shotT * 0.045 + this.shot, r = 560;
        cam.position.set(70 + Math.sin(a) * r, 330, -180 + Math.cos(a) * r);
        this.look.set(70, 130, -180); fov = 52; ox = portrait ? 0 : -0.12;
      }
      this.place(this.look, fov);
    } else if (this.mode === 'garage') {
      if (!this.dragging) this.orbit += dt * 0.16;
      // Машина целиком помещается в свободной от панели части экрана
      const free = portrait ? 1 : 1 - this.panel / this.w, p = this.orbitPitch;
      const a = V.yaw + this.orbit, r = clamp(big.span / (0.728 * (this.w / this.h) * free), 6.4 + big.dist, 14);
      cam.position.set(V.pos.x + Math.sin(a) * r * Math.cos(p), V.pos.y + 0.5 + Math.sin(p) * r, V.pos.z + Math.cos(a) * r * Math.cos(p));
      this.look.set(V.pos.x, V.pos.y + big.mid, V.pos.z);
      fov = 40; ox = portrait ? 0 : -this.panel / this.w / 2; oy = portrait ? 0.26 : 0;
      this.place(this.look, fov);
    } else if (this.mode === 'hood') {
      this.e.set(V.pitch, V.yaw + Math.PI, -V.roll * 0.8);
      this.q.setFromEuler(this.e);
      const hc = car.P.hoodCam || [1.17, 0.42];
      this.tmp.set(0, hc[0], -hc[1]).applyQuaternion(this.q.clone());
      cam.position.copy(V.pos).add(this.tmp); cam.position.y += V.heave + car.setup.ride;
      cam.quaternion.copy(this.q);
      cam.rotateX(-0.055);
      fov = 66 + smoothstep(15, 80, car.speed) * 13;
      if (portrait) fov += 14;
      this.setFov(fov, dt);
    } else {
      // Погоня: смотрим по смеси курса кузова и направления скорости
      const v = car.speed;
      const drift = car.u > 4 ? clamp(car.beta, -0.9, 0.9) * 0.6 : 0;
      const want = V.yaw + drift;
      if (this.snap) { this.dir = want; this.y = V.pos.y; this.dist = 6 + big.dist; this.slope = car.gradF; }
      this.dir += wrapAngle(want - this.dir) * (1 - Math.exp(-(4.2 + v * 0.05) * dt));
      this.y = damp(this.y, V.pos.y + Math.max(0, V.heave) * 0.5, 16, dt);
      this.slope = damp(this.slope, car.gradF, 3, dt);
      this.dist = damp(this.dist, 5.6 + big.dist + smoothstep(0, 75, v) * 1.3 - clamp(car.axF, -12, 12) * -0.02, 3, dt);
      const d = this.dist, sx = Math.sin(this.dir), sz = Math.cos(this.dir);
      cam.position.set(V.pos.x - sx * d, this.y + 2.05 + big.up - this.slope * d * 0.85, V.pos.z - sz * d);
      const s = this.track.sample(cam.position.x, cam.position.z, V.pos.y + 0.6, (this.s ||= {}));
      cam.position.y = Math.max(cam.position.y, s.h + 0.9);
      // Стена между машиной и камерой: подъезжаем ближе
      const free = this.track.city.clear(V.pos.x, V.pos.z, cam.position.x, cam.position.z, cam.position.y);
      this.near = this.snap ? free : free < (this.near ?? 1) ? free : damp(this.near ?? 1, free, 4, dt);
      if (this.near < 0.999) { const k = Math.max(0.3, this.near - 0.06); cam.position.x = lerp(V.pos.x, cam.position.x, k); cam.position.z = lerp(V.pos.z, cam.position.z, k); }
      this.look.set(V.pos.x + sx * 5, this.y + 1.0 + big.up * 0.8 + this.slope * 5, V.pos.z + sz * 5);
      fov = 58 + smoothstep(10, 80, v) * 18;
      if (portrait) fov += 16;
      cam.up.copy(UP); cam.lookAt(this.look);
      this.setFov(fov, dt);
      cam.rotateZ(-V.roll * 0.12);
    }

    // Тряска от скорости, обочины и ударов
    if (this.mode === 'chase' || this.mode === 'hood') {
      this.shake = damp(this.shake, 0, 6, dt);
      const amp = this.shake * 0.05 + (car.wheelsOnGrass / 4) * smoothstep(2, 30, car.speed) * 0.012 + smoothstep(45, 90, car.speed) * 0.0016;
      cam.rotateX(Math.sin(this.t * 61) * amp); cam.rotateY(Math.sin(this.t * 47 + 1) * amp * 0.7);
    }
    this.snap = false;

    const k = 1 - Math.exp(-5 * dt);
    if (Math.abs(ox - this.offX) + Math.abs(oy - this.offY) > 0.001) { this.offX = lerp(this.offX, ox, k); this.offY = lerp(this.offY, oy, k); this.applyOffset(); }
  }

  place(look, fov) {
    this.cam.up.copy(UP); this.cam.lookAt(look);
    if (this.fov !== fov) { this.fov = this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
  }

  setFov(fov, dt) {
    this.fov = this.snap ? fov : damp(this.fov, fov, 4, dt);
    this.cam.fov = this.fov; this.cam.updateProjectionMatrix();
  }
}
