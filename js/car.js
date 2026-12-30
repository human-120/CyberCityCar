// Машина: физика (подвеска, шины, трансмиссия) и связь с 3D-моделью.
import * as THREE from 'three';
import { CAR, CARS } from './config.js';
import { clamp, lerp, smoothstep, damp, wrapAngle, approach } from './util.js';
import { buildCarModel } from './carModel.js';
import { buildTaycanModel } from './taycanModel.js';
import { buildPickupModel } from './pickupModel.js';

const G = 9.81;
const BUILD = { coupe: buildCarModel, taycan: buildTaycanModel, pickup: buildPickupModel };
const RPM = 60 / (Math.PI * 2);

// Настройки гаража -> коэффициенты физики. Эти же числа рисуют шкалы в гараже.
export function deriveSetup(g, P = CAR) {
  const cg = P.cg + (g.clearance / 1000) * 1.7;
  const c = Math.abs(g.camber);
  const halfTrack = P.halfTrack + g.trackWidth / 1000;
  return {
    cg, halfTrack,
    ride: g.clearance / 1000,
    freq: 13.5 * Math.sqrt(g.stiffness),
    zeta: 0.42 * g.damping,
    stiffness: g.stiffness,
    latGrip: 1.1 + 0.095 * (1 - ((c - 2.6) / 2.6) ** 2) + 0.05 * (1 - g.stiffness),
    longGrip: 1.03 - 0.024 * c,
    latLoss: 0.27 * (cg / halfTrack),
    steerRate: 0.65 + 0.35 * g.stiffness,
    drag: 1 + g.trackWidth / 600 + g.clearance / 900,
    bumpTravel: 0.075 + g.clearance / 1000 * 0.8 + (P.travel || 0),
    droop: 0.11 + (P.travel || 0),
    rearGrip: g.rearGrip, lock: g.steerLock,
    loose: clamp((1 - g.rearGrip) / 0.2, 0, 1),                              // насколько ослаблен контроль тяги
    front: (P.awd || 0) * clamp((g.rearGrip - 0.7) / 0.3, 0.2, 1),          // скользкая корма — тяга уходит назад
    grip: { asphalt: CAR.gripAsphalt * (1 - 0.09 * g.tread), curb: CAR.gripCurb * (1 - 0.02 * g.tread), grass: CAR.gripGrass + 0.36 * g.tread },
    grassDrag: 1 - 0.65 * g.tread,
    ground: (P.ground || 0.17) + g.clearance / 1000,
  };
}

// Оценка 0..1 для шкал в гараже
export function setupRating(g, P = CAR) {
  const s = deriveSetup(g, P);
  const corner = s.latGrip * (1 - s.latLoss * 1.3);
  return {
    corner: clamp((corner - 0.8) / 0.22, 0.05, 1),
    brake: clamp((s.longGrip - 0.89) / 0.14, 0.05, 1),
    response: clamp((s.steerRate - 0.8) / 0.5 * 0.8 + (0.6 - s.cg) * 0.9, 0.05, 1),
    drift: clamp((1.05 - g.rearGrip) / 0.3 * 0.55 + (g.steerLock - 0.8) / 0.7 * 0.5 - s.front * 0.35, 0.05, 1),
    offroad: clamp((s.grip.grass - CAR.gripGrass) / 0.36 * 0.5 + (s.ground - 0.12) / 0.38 * 0.5, 0.05, 1),
    bumps: clamp(0.5 + (P.travel || 0) * 3 + (g.clearance / 1000) * 5 - (g.stiffness - 1) * 0.6 - Math.abs(g.damping - 1.1) * 0.35, 0.05, 1),
  };
}

const torqueCurve = (rpm) => {
  const k = [[0, 0.45], [1000, 0.55], [2500, 0.78], [4500, 0.96], [5800, 1], [7000, 0.94], [7900, 0.82], [9000, 0.5]];
  for (let i = 1; i < k.length; i++) if (rpm < k[i][0]) return lerp(k[i - 1][1], k[i][1], (rpm - k[i - 1][0]) / (k[i][0] - k[i - 1][0]));
  return 0.5;
};
const tire = (a, B, C) => Math.sin(C * Math.atan(B * a));

export class Car {
  constructor(scene, track, envMap, id, garage) {
    this.track = track; this.scene = scene; this.envMap = envMap; this.models = {};
    this.use(id);
    this.events = [];               // удары, переключения и т.п. — разбирает main.js
    this.wheels = [0, 1, 2, 3].map(() => ({ s: {}, bump: 0, h: 0, x: 0, z: 0, spinAngle: 0 }));
    this.loc = {};
    this.discHeat = [0, 0];
    this.prev = {}; this.view = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, heave: 0 };
    this.place(0, 0);
    this.applyGarage(garage);
  }

  // Сменить машину: своя модель, масса, размеры и привод
  use(id) {
    if (this.model) this.scene.remove(this.model.root);
    this.id = id; this.P = CARS[id]; this.L = this.P.frontAxle + this.P.rearAxle;
    this.bumpers = [1, 0, -1].map((k) => k * (this.P.halfLength - this.P.halfWidth));      // круги, которыми машина касается стен
    this.model = this.models[id] ||= BUILD[id](this.envMap); this.scene.add(this.model.root);
  }

  applyGarage(g) {
    this.garage = { ...g };
    this.setup = deriveSetup(g, this.P);
    this.model.paint.color.set(g.color);
    this.model.rimMat.color.set(g.rimColor);
    this.model.setRimStyle(g.rimStyle);
  }

  // Толчок подвески, чтобы в гараже были видны жёсткость и демпфирование
  poke() { this.vy = -0.55; this.pitchV += 0.12; }

  place(idx, d = 0, gear = 1) {
    const t = this.track, p = t.point(idx, d);
    this.hint = t.wrap(idx);
    this.placeAt(p.x, p.y, p.z, t.heading(idx), gear);
  }

  placeAt(x, y, z, yaw, gear = 1) {
    this.x = x; this.z = z; this.yaw = yaw;
    this.vx = this.vz = 0; this.r = 0;
    this.y = y; this.ground = y; this.lost = false; this.safeT = 0; this.touching = 0; this.vy = 0; this.airborne = false;
    this.pitch = this.pitchV = this.roll = this.rollV = 0;
    this.gear = gear; this.shiftT = 0; this.autoCool = 0;
    this.rpm = this.P.idle; this.spin = 0; this.steer = 0; this.axF = this.ayF = 0; this.load = 1;
    this.u = this.w = 0; this.beta = 0; this.limiterT = 0; this.driftT = 0;
    this.slipF = this.slipR = 0; this.rearW = 0; this.frontW = 0; this.gLast = null;
    this.throttle = this.brake = 0; this.wheelsOnGrass = 0;
    for (const w of this.wheels) w.bump = 0;
    this.locate();
    this.pitch = this.gradF; this.roll = this.gradL;
    this.savePrev();
  }

  locate() {
    const t = this.track, s = Math.sin(this.yaw), c = Math.cos(this.yaw), ht = this.setup?.halfTrack ?? this.P.halfTrack;
    t.sample(this.x, this.z, this.y, this.loc);
    this.lost = this.loc.h < -50;
    const base = this.lost ? -6 : this.loc.h;
    this.wheels.forEach((w, i) => {
      const lz = i < 2 ? this.P.frontAxle : -this.P.rearAxle, lx = (i % 2 ? -1 : 1) * ht;
      w.x = this.x + s * lz + c * lx; w.z = this.z + c * lz - s * lx;
      t.sample(w.x, w.z, this.y, w.s);
      w.h = w.s.h < -50 ? base : w.s.h;
    });
    const [a, b, d, e] = this.wheels.map((w) => w.h);
    this.ground = (a + b + d + e) / 4;
    this.gradF = (a + b - d - e) / 2 / this.L;
    this.gradL = (a + d - b - e) / 2 / (2 * ht);
  }

  get speed() { return Math.hypot(this.vx, this.vz); }
  get kmh() { return this.speed * 3.6; }
  gearName() { return this.gear < 0 ? 'R' : this.P.electric ? 'D' : this.gear === 0 ? 'N' : String(this.gear); }
  ratio(g = this.gear) { if (this.P.electric) return Math.sign(g); return g > 0 ? this.P.gears[g] * this.P.finalDrive : g < 0 ? -this.P.reverse * this.P.finalDrive : 0; }

  shift(dir) {
    if (this.P.electric) {                                   // только D и R
      const g = dir > 0 ? 1 : -1; if (g === this.gear) return;
      if (Math.abs(this.u) > 2) return this.events.push({ type: 'deny', text: `${g > 0 ? 'D' : 'R'} включается только после остановки` });
      this.gear = g; return;
    }
    const g = clamp(this.gear + dir, -1, 6);
    if (g === this.gear) return;
    if (g < 0 && this.u > 2) return this.events.push({ type: 'deny', text: 'R включается только после остановки' });
    if (g > 0 && this.gear === 0 && this.u < -2) return this.events.push({ type: 'deny', text: 'Сначала остановитесь, затем включайте 1' });
    if (dir < 0 && g > 0 && (this.u / this.P.wheelRadius) * this.ratio(g) * RPM > this.P.limiter * 1.09) return this.events.push({ type: 'deny', text: `Слишком быстро для ${g}-й передачи` });
    this.gear = g;
    this.shiftT = this.P.shiftTime;
    this.events.push({ type: 'shift', dir });
  }

  step(dt, inp) {
    const S = this.setup, m = this.P.mass;
    this.savePrev();
    this.throttle = inp.throttle; this.brake = inp.brake; this.handbrake = inp.handbrake;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const u = this.vx * s + this.vz * c, w = this.vx * c - this.vz * s;
    const au = Math.abs(u), v = this.speed;
    this.beta = v > 1.5 ? Math.atan2(w, au) : 0;

    // --- Поверхность под осями ---
    const mu = (i) => S.grip[this.wheels[i].s.surface];
    const muF = (mu(0) + mu(1)) / 2, muR = (mu(2) + mu(3)) / 2;
    this.wheelsOnGrass = this.wheels.filter((q) => q.s.surface === 'grass').length;

    // --- Вертикаль: подпрыгивание кузова и разгрузка шин ---
    let bumpMean = 0, bumpF = 0, bumpL = 0;
    this.wheels.forEach((q, i) => {
      q.bump = damp(q.bump, v > 0.3 ? q.s.bump : q.bump, 45, dt);
      bumpMean += q.bump / 4; bumpF += (i < 2 ? 1 : -1) * q.bump / 2; bumpL += (i % 2 ? -1 : 1) * q.bump / 2;
    });
    const gy = this.ground + bumpMean;
    const gVel = this.gLast === null ? 0 : clamp((gy - this.gLast) / dt, -20, 20);
    this.gLast = gy;
    const comp = gy - this.y, wn = S.freq;
    let f = 0;
    if (comp > -S.droop) {
      f = G + wn * wn * comp + 2 * S.zeta * wn * (gVel - this.vy);
      if (comp > S.bumpTravel) {
        f += (comp - S.bumpTravel) * 2600;
        if (comp > S.bumpTravel + 0.03 && this.vy - gVel < -0.8) this.events.push({ type: 'scrape', power: comp });
      }
    }
    f = clamp(f, 0, 6 * G);
    if (this.airborne && f > 0 && this.vy - gVel < -1.6) this.events.push({ type: 'land', power: Math.min(1, (gVel - this.vy) / 5) });
    this.airborne = f === 0;
    this.vy += (f - G) * dt; this.y += this.vy * dt;
    if (gy - this.y > 0.24) { this.y = gy - 0.24; this.vy = Math.max(this.vy, gVel); }
    this.load = damp(this.load, clamp(f / G, 0, 1.6), 40, dt);

    // --- Нагрузка на оси и предел сцепления ---
    const down = this.P.downforce * u * u;
    const trans = (m * this.axF * S.cg) / this.L;
    const Fzf = Math.max(0, ((m * G * this.P.rearAxle) / this.L) * this.load - trans + down * 0.42);
    const Fzr = Math.max(0, ((m * G * this.P.frontAxle) / this.L) * this.load + trans + down * 0.58);
    const latK = S.latGrip * (1 - S.latLoss * Math.min(1.4, Math.abs(this.ayF) / G));
    const capF = muF * Fzf, capR = muR * Fzr;

    // --- Руль ---
    const gripAcc = muF * G * 1.05;
    const maxSteer = Math.min(this.P.maxSteer * Math.min(1.2, S.lock), (this.L * gripAcc) / Math.max(1, u * u) + 0.1 * S.lock);
    let target = inp.steer * maxSteer;
    if (u > 5) target += clamp(this.beta, -0.75, 0.75) * smoothstep(0.03, 0.16, Math.abs(this.beta)) * 0.82; // помощь в контрруле
    this.steer = approach(this.steer, clamp(target, -0.68 * Math.max(1, S.lock), 0.68 * Math.max(1, S.lock)), 4.6 * S.steerRate * dt);
    const low = clamp(u / 3, -1, 1), den = Math.max(au, 3);
    const af = Math.atan2(w + this.P.frontAxle * this.r, den) - this.steer * low;
    const ar = Math.atan2(w - this.P.rearAxle * this.r, den);

    // --- Двигатель и трансмиссия ---
    const rk = this.P.limiter / 8000;                        // насколько мотор «низовее» купе
    this.shiftT = Math.max(0, this.shiftT - dt);
    this.autoCool = Math.max(0, this.autoCool - dt);
    if (!this.P.electric && inp.autoGear && this.gear > 0 && !this.shiftT && !this.autoCool && !inp.hold) {
      const at = (g) => (au / this.P.wheelRadius) * this.ratio(g) * RPM;
      if (this.gear < 6 && at(this.gear) > 7350 * rk && this.throttle > 0.3) { this.shift(1); this.autoCool = 0.45; }
      else if (this.gear > 1 && at(this.gear - 1) < (this.throttle > 0.5 ? 5600 : 4300) * rk) { this.shift(-1); this.autoCool = 0.3; }
    }
    const ratio = this.ratio();
    const engaged = ratio !== 0 && !this.shiftT && !this.handbrake && !inp.hold;
    const wheelRpm = Math.max(0, (this.rearW * ratio) * RPM);
    if (this.P.electric) this.rpm = 0;
    else if (engaged) {
      const launch = this.P.idle + this.throttle * 2700 * rk;
      this.rpm = damp(this.rpm, Math.max(wheelRpm, launch, this.P.idle), 26, dt);
    } else {
      const free = this.P.idle + this.throttle * (this.P.limiter + 250 - this.P.idle);
      this.rpm = approach(this.rpm, this.shiftT && ratio ? Math.max(this.P.idle, wheelRpm) : free, (free > this.rpm ? 13000 : 7000) * dt);
    }
    this.limiterT = Math.max(0, this.limiterT - dt);
    if (this.rpm > this.P.limiter) { this.limiterT = 0.05; this.rpm = Math.min(this.rpm, this.P.maxRpm); if (!engaged) this.rpm -= 350; }
    this.limiting = this.limiterT > 0;
    let Fd = 0;
    let Ff = 0;                                              // тяга передней оси (полный привод)
    if (this.P.electric) {
      const top = this.gear > 0 ? this.P.topSpeed : this.P.reverseSpeed, F = engaged ? Math.min(this.P.maxForce, this.P.power / Math.max(au, 1)) * clamp((top - au) / 3, 0, 1) * this.throttle * this.gear : 0;
      Ff = F * S.front; Fd = F - Ff;
      const regen = engaged && this.throttle < 0.08 && au > 1.5 ? -0.25 : 0;
      this.powerK = damp(this.powerK || 0, F ? Math.abs(F) * Math.max(au, 4) / this.P.power : regen, 9, dt);
    } else if (engaged && !this.limiting) { const F = (this.P.torque * torqueCurve(this.rpm / rk) * this.throttle * ratio * 0.92) / this.P.wheelRadius; Ff = F * S.front; Fd = F - Ff; }

    // --- Задняя ось: тяга, ручник, пробуксовка ---
    // Ручник «взводит» дрифт; дальше его держат газ и руль
    const ab = Math.abs(this.beta);
    if ((this.handbrake && u > 6) || (ab > 0.24 * S.rearGrip ** 3 && this.throttle > 0.6 && Math.abs(inp.steer) > 0.3)) this.driftT = 0.7;
    else if (ab > 0.13 && this.throttle > 0.25 && u > 5) this.driftT = Math.max(this.driftT, 0.15);
    else this.driftT = Math.max(0, this.driftT - dt);
    const armed = this.driftT > 0 && u > 4;
    const drifting = this.handbrake || armed || ab > 0.17;
    const latUse = Math.abs(tire(ar, 13, 1.35));
    let Fxr, latR = 1, spinTarget = 0, resist = 0;
    const longCap = capR * S.longGrip * 0.95;
    if (drifting) {
      const rho = capR > 0 ? Math.abs(Fd) / capR : 0;
      Fxr = clamp(Fd, -longCap, longCap);
      latR = Math.max(0.68, Math.sqrt(Math.max(0, 1 - 0.5 * Math.min(1, rho * rho))));
      if (Fd) spinTarget = Math.min(13, rho * 9 * Math.min(1, Math.abs(this.beta) * 3));
    } else {
      const lim = longCap * lerp(Math.sqrt(Math.max(0.1, 1 - (0.92 * latUse) ** 2)), 1, S.loose); // мягкий контроль тяги
      Fxr = clamp(Fd, -lim, lim);
      latR = Math.max(0.5, 1 - (0.3 + 0.42 * S.loose * Math.min(1, Math.abs(inp.steer) * 1.5)) * (capR > 0 ? (Fxr / capR) ** 2 : 0));
      if (au < 13 && Math.abs(Fd) > lim * 1.15) spinTarget = Math.min(6, (Math.abs(Fd) / Math.max(1, lim) - 1) * 6) * (1 - au / 14);
    }
    if (!armed) latR *= 1.07 * S.rearGrip;
    if (this.handbrake) { latR = 0.45; resist += capR * 0.5; }
    this.spin = damp(this.spin, spinTarget, 9, dt);

    // --- Тормоза (только замедляют, назад не везут) ---
    const bf = Math.min(this.brake * this.P.brakeForce * 0.62, capF * S.longGrip * 0.95);
    const br = this.handbrake ? 0 : Math.min(this.brake * this.P.brakeForce * 0.38, capR * S.longGrip * 0.9);
    resist += bf + br;
    const limF = capF * S.longGrip * 0.95 * Math.sqrt(Math.max(0.1, 1 - (0.92 * Math.abs(tire(af, 11.5, 1.42))) ** 2)), Fxf = clamp(Ff, -limF, limF);
    const latF = Math.sqrt(1 - 0.45 * (capF > 0 ? (bf / capF) ** 2 : 0)) * Math.sqrt(1 - 0.4 * (capF > 0 ? (Fxf / capF) ** 2 : 0));
    if (br > 0) latR *= Math.sqrt(1 - 0.35 * (br / capR) ** 2);

    // --- Боковые силы ---
    const Fyf = -capF * latK * latF * tire(af, 11.5, 1.42);
    const Fyr = -capR * latK * latR * tire(ar, 13, 1.35);

    // --- Сопротивления ---
    const grass = this.wheelsOnGrass / 4;
    resist += m * G * (0.013 + 0.055 * grass * S.grassDrag) + grass * 60 * au * S.grassDrag;
    if (this.P.electric) { if (engaged && this.throttle < 0.08 && au > 0.4) resist += m * 1.3; }   // рекуперация
    else if (engaged && this.throttle < 0.08 && au > 0.4) resist += ((30 + this.rpm * 0.011) * Math.abs(ratio)) / this.P.wheelRadius;
    if (inp.hold) resist += 20000;
    const drag = this.P.dragArea * S.drag * v;

    // --- Интегрирование ---
    const onG = Math.min(1, this.load + 0.05);
    let ax = (Fxr + Fxf * Math.cos(this.steer) - Fyf * Math.sin(this.steer) * low - drag * u) / m - G * this.gradF * onG;
    const ay = (Fyr + Fyf * Math.cos(this.steer) + Fxf * Math.sin(this.steer) - drag * w) / m - G * this.gradL * onG;
    const u1 = u + ax * dt;
    const stop = Math.min((resist / m) * dt, Math.abs(u1)) * Math.sign(u1);
    ax -= stop / dt;
    this.axF = damp(this.axF, ax, 14, dt); this.ayF = damp(this.ayF, ay, 14, dt);
    this.vx += (ax * s + ay * c) * dt; this.vz += (ax * c - ay * s) * dt;

    let rd = (this.P.frontAxle * (Fyf * Math.cos(this.steer) + Fxf * Math.sin(this.steer)) - this.P.rearAxle * Fyr) / this.P.inertia;
    rd -= this.r * (armed ? 0.5 : 1.3 + Math.max(0, u) * 0.03);
    if (armed) {
      // Аркадная помощь: руль задаёт угол заноса, поворот кузова подстраивается под него
      const want = -inp.steer * (this.handbrake ? 0.72 : 0.42 + 0.16 * this.throttle) * Math.min(1.25, S.lock);
      const rWant = clamp(ay / Math.max(6, u) + 3.2 * (this.beta - want), -2.3, 2.3);
      rd += (rWant - this.r) * 7;
    } else if (ab > 0.6 && u > 0) rd += (ab - 0.6) * Math.sign(this.beta) * 14 - this.r * 1.6; // от разворота
    this.r += rd * dt;
    this.r = clamp(this.r, -3, 3);
    if (v < 0.25 && this.throttle < 0.02) { this.r = 0; if (this.brake || inp.hold || v < 0.08) this.vx = this.vz = 0; }
    this.yaw += this.r * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.u = u; this.w = w;

    // --- Крен и тангаж кузова ---
    const kp = 0.0036 / S.stiffness * (S.cg / 0.48), wr = 12 * Math.sqrt(S.stiffness), zr = 0.5 * this.garage.damping;
    const pT = Math.atan(this.gradF + bumpF / this.L) + kp * this.axF, rT = Math.atan(this.gradL + bumpL / (2 * S.halfTrack)) + kp * 1.35 * this.ayF;
    if (!this.airborne) {
      this.pitchV += (wr * wr * (pT - this.pitch) - 2 * zr * wr * this.pitchV) * dt;
      this.rollV += (wr * wr * (rT - this.roll) - 2 * zr * wr * this.rollV) * dt;
    } else { this.pitchV *= 1 - 1.5 * dt; this.rollV *= 1 - 1.5 * dt; }
    this.pitch += this.pitchV * dt; this.roll += this.rollV * dt;

    // --- Вращение колёс и нагрев дисков ---
    const lock = this.handbrake ? 0 : 1;
    this.rearW = damp(this.rearW, ((u + this.spin * Math.sign(ratio || 1)) / this.P.wheelRadius) * lock, 30, dt);
    this.frontW = u / this.P.wheelRadius;
    this.discHeat[0] = clamp(this.discHeat[0] + ((bf / 12000) * au * 0.018 - this.discHeat[0] * 0.35) * dt, 0, 1);
    this.discHeat[1] = clamp(this.discHeat[1] + (((br + (this.handbrake ? 4000 : 0)) / 9000) * au * 0.01 - this.discHeat[1] * 0.35) * dt, 0, 1);

    // --- Скольжение для дыма, следов и звука ---
    const act = smoothstep(3, 9, v) * (this.airborne ? 0 : 1);
    this.slipR = Math.max(smoothstep(0.13, 0.36, Math.abs(ar)) * act, clamp(this.spin / 7, 0, 1) * (this.airborne ? 0 : 1), this.handbrake ? 0.8 * smoothstep(2, 8, v) : 0);
    this.slipF = Math.max(smoothstep(0.15, 0.34, Math.abs(af)) * act * 0.8, this.brake > 0.8 ? 0.22 * act : 0);

    this.locate();
    this.collide();
    this.remember(dt);
    if (!Number.isFinite(this.x + this.z + this.y + this.yaw + this.vx)) { this.safe.length = 0; this.place(this.hint); }
    else if (this.lost && this.y < -1.5) this.recover();     // упали в канал
  }

  // Стены, столбы и припаркованные машины. Удар — обычный импульс в точке касания, он же разворачивает кузов
  collide() {
    const m = this.P.mass, I = this.P.inertia; this.touching = Math.max(0, this.touching - 1);
    for (let it = 0; it < 4; it++) {
      const s = Math.sin(this.yaw), c = Math.cos(this.yaw); let hit = null;
      for (const l of this.bumpers) { const h = this.track.city.touch(this.x + s * l, this.z + c * l, this.P.halfWidth, this.y); if (h && (!hit || h.pen > hit.pen)) hit = h; }
      if (!hit) break;
      const { nx, nz, pen, px, pz } = hit; this.touching = 30;
      this.x += nx * (pen + 0.002); this.z += nz * (pen + 0.002);
      const rx = px - this.x, rz = pz - this.z, vn = (this.vx + this.r * rz) * nx + (this.vz - this.r * rx) * nz;
      if (vn < 0) {
        const arm = rz * nx - rx * nz, j = (-1.14 * vn) / (1 / m + (arm * arm) / I);
        this.vx += (nx * j) / m; this.vz += (nz * j) / m; this.r = clamp(this.r + (arm * j) / I, -2.6, 2.6);
        const keep = 1 - Math.min(0.35, -vn * 0.02) - 0.002, t = this.vx * nz - this.vz * nx, n = this.vx * nx + this.vz * nz;
        this.vx = nz * t * keep + nx * n; this.vz = -nx * t * keep + nz * n;
        if (vn < -0.8) this.events.push({ type: 'hit', power: clamp(-vn / 14, 0.05, 1), x: px, y: this.y, z: pz });
        else this.events.push({ type: 'rub', x: px, y: this.y, z: pz });
      }
      this.locate();
    }
  }

  // Запоминаем места, где машина спокойно ехала по дороге: туда вернёт R
  remember(dt) {
    this.safe ||= []; this.safeT += dt;
    if (this.safeT < 0.6 || this.lost || this.airborne || this.touching || this.speed < 2.5 || Math.abs(this.beta) > 0.25 || this.wheels.some((w) => w.s.surface !== 'asphalt')) return;
    const l = this.safe[this.safe.length - 1]; if (l && Math.hypot(l.x - this.x, l.z - this.z) < 7) return;
    this.safeT = 0; this.safe.push({ x: this.x, y: this.y, z: this.z, yaw: this.yaw }); if (this.safe.length > 40) this.safe.shift();
  }
  recover() {
    let p; do p = this.safe?.pop(); while (p && Math.hypot(p.x - this.x, p.z - this.z) < 6);
    if (p) this.placeAt(p.x, p.y, p.z, p.yaw); else this.place(this.hint);
  }

  savePrev() {
    const p = this.prev;
    p.x = this.x; p.y = this.y; p.z = this.z; p.yaw = this.yaw; p.pitch = this.pitch; p.roll = this.roll; p.ground = this.ground;
  }

  // Обновление модели; a — доля между двумя шагами физики
  render(a, dt) {
    const p = this.prev, M = this.model, S = this.setup, V = this.view;
    const yaw = p.yaw + (this.yaw - p.yaw) * a, ground = lerp(p.ground, this.ground, a), y = lerp(p.y, this.y, a);
    V.pos.set(lerp(p.x, this.x, a), ground, lerp(p.z, this.z, a));
    V.yaw = yaw; V.pitch = lerp(p.pitch, this.pitch, a); V.roll = lerp(p.roll, this.roll, a);
    V.heave = clamp(y - ground, -0.13, 1.5);
    M.root.position.copy(V.pos);
    M.root.rotation.y = yaw;
    M.body.position.y = V.heave + S.ride;
    M.body.rotation.set(-V.pitch, 0, V.roll);
    M.blob.rotation.set(-Math.PI / 2 - Math.atan(this.gradF), Math.atan(this.gradL), 0);
    M.blob.material.opacity = clamp(1 - Math.max(0, V.heave) * 1.4, 0.2, 1) * 0.8;

    const lift = Math.max(0, V.heave - 0.1);       // в прыжке колёса уходят вслед за кузовом
    M.wheels.forEach((w, i) => {
      const q = this.wheels[i], front = i < 2;
      q.spinAngle += (front ? this.frontW : this.rearW) * dt;
      w.pivot.position.set(w.side * S.halfTrack, q.h - this.ground + q.bump + this.P.wheelRadius + lift, front ? this.P.frontAxle : -this.P.rearAxle);
      w.pivot.rotation.y = front ? this.steer : 0;
      w.camber.rotation.z = (w.side * Math.abs(this.garage.camber) * Math.PI) / 180;
      w.spin.rotation.x = q.spinAngle * w.side;
      w.discMat.emissiveIntensity = (this.discHeat[front ? 0 : 1] ** 2) * 2.4;
    });
    const b = this.brake > 0.05 || this.handbrake;
    M.tailMat.color.setRGB(b ? 3.4 : 0.75, b ? 0.12 : 0.03, b ? 0.08 : 0.02);
    M.reverseMat.color.setRGB(...(this.gear < 0 ? [2.4, 2.4, 2.3] : [0.05, 0.052, 0.055]));
  }
}

