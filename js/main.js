// Точка сборки: рендер, состояния (меню / гараж / гонка / пауза), игровой цикл и правила круга.
import * as THREE from 'three';
import { QUALITY } from './config.js';
import { approach, clamp } from './util.js';
import { loadCity, City } from './city.js';
import { Route } from './route.js';
import { Night } from './night.js';
import { Car } from './car.js';
import { CameraRig } from './camera.js';
import { Particles } from './particles.js';
import { GameAudio } from './audio.js';
import { Nav } from './nav.js';
import { MapView } from './mapView.js';
import { UI, loadStore, saveStore, formatTime } from './ui.js';

const H = 1 / 120;                     // шаг физики
const WHITE = new THREE.Color(1, 1, 1);
const GRID = -4;                       // стартовое место, отсчётов от линии

class Game {
  constructor(data) {
    this.store = loadStore();
    this.renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene'), antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.info.autoReset = false;
    this.scene = new THREE.Scene();

    this.city = new City(this.scene, data);
    this.track = new Route(this.scene, this.city);
    this.night = new Night(this.scene, this.renderer, this.city);
    this.car = new Car(this.scene, this.track, this.night.envMap, this.store.car, this.store.garage);
    this.nav = new Nav(this.scene, this.city);
    this.mapView = new MapView(document.getElementById('bigmap'), this.city, this.track, this.nav);
    this.mapView.onPick = (x, z) => { const note = this.nav.set(x, z, this.car); this.ui.mapInfo(this.nav, note); this.audio.beep(720, 0.08, 0.1); };
    this.car.place(GRID);
    this.particles = new Particles(this.scene);
    this.rig = new CameraRig(this.track);
    this.audio = new GameAudio(this.store.settings);

    this.keys = new Set();
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, hold: true, autoGear: false };
    this.state = 'menu'; this.back = 'menu';
    this.acc = 0; this.fps = 60; this.tick = 0;
    this.resetRace();

    this.ui = new UI(this.store, {
      action: (a) => this.action(a),
      car: (id) => { const c = this.car, at = [c.x, c.y, c.z, c.yaw]; c.use(id); c.applyGarage(this.store.garage); c.placeAt(...at); this.race.best = this.store.best; },
      settings: (k) => { if (k === 'drawDistance') this.applyView(); if (k === 'quality') this.applyQuality(); this.audio.setVolumes(this.store.settings); if (k === 'telemetry') this.ui.telemetry(this.store.settings.telemetry); },
      preset: () => { this.car.applyGarage(this.store.garage); this.car.poke(); },
      garage: (k) => { this.car.applyGarage(this.store.garage); if (['clearance', 'stiffness', 'damping'].includes(k)) this.car.poke(); },
    });
    this.ui.initMap(this.track);
    this.ui.menuInfo(this.track, this.store.best);
    this.ui.telemetry(this.store.settings.telemetry);
    this.rig.onCut = () => { if (this.state !== 'menu') return; this.ui.fade(true); setTimeout(() => this.ui.fade(false), 520); };

    this.applyQuality(); this.applyView();
    this.bind();
    this.setState('menu');
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------- Настройки рендера ----------
  applyQuality() {
    const q = QUALITY[this.store.settings.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.night.setQuality(q); this.city.setQuality(q); this.particles.setQuality(q);
    this.resize();
  }
  applyView() { const d = this.store.settings.drawDistance; this.city.setView(d); this.rig.setView(d); }
  resize() {
    const w = window.innerWidth || 1, h = window.innerHeight || 1;
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this.rig.panel = Math.min(439, w);
    this.night.resize(w, h, this.rig.cam);
  }

  // ---------- Ввод ----------
  bind() {
    addEventListener('resize', () => this.resize());
    const used = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    addEventListener('keydown', (e) => {
      this.audio.unlock();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.state === 'race') {
        if (used.has(e.code)) e.preventDefault();
        if (!e.repeat) this.press(e.code);
      } else {
        if (this.state === 'map' && ['Escape', 'KeyM', 'Enter'].includes(e.code)) { e.preventDefault(); if (e.code !== 'Enter' || e.target === document.body) this.action('resume'); }
        else if (e.code === 'Escape' || (e.code === 'KeyP' && this.state === 'pause')) { e.preventDefault(); this.action(this.state === 'pause' ? 'resume' : 'back'); }
        else if (this.ui.menuKey(e.code)) e.preventDefault();
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); if (this.state === 'race') this.action('pause'); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'race') this.action('pause');
      this.audio.suspend(document.hidden);
    });
    addEventListener('pointerdown', () => this.audio.unlock());

    // Осмотр машины в гараже
    const cv = this.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => { if (this.state === 'garage') { this.rig.dragging = true; this.px = e.clientX; this.py = e.clientY; cv.setPointerCapture(e.pointerId); } });
    cv.addEventListener('pointermove', (e) => { if (this.rig.dragging) { this.rig.drag(e.clientX - this.px, e.clientY - this.py); this.px = e.clientX; this.py = e.clientY; } });
    for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => { this.rig.dragging = false; });

    // Сенсорные кнопки повторяют клавиши
    for (const b of document.querySelectorAll('#touch button')) {
      const code = b.dataset.key;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('down'); this.press(code); });
      for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => { b.classList.remove('down'); this.keys.delete(code); });
    }
  }

  press(code) {
    this.keys.add(code);
    if (code === 'ArrowUp') this.car.shift(1);
    else if (code === 'ArrowDown') this.car.shift(-1);
    else if (code === 'KeyC') this.action('camera');
    else if (code === 'KeyV') this.action('dash');
    else if (code === 'KeyR') this.recover();
    else if (code === 'KeyM') this.action('map');
    else if (code === 'Escape' || code === 'KeyP') this.action('pause');
  }

  readInput(dt) {
    const k = this.keys, i = this.input, s = this.store.settings.sensitivity;
    const steer = (k.has('KeyA') ? 1 : 0) - (k.has('KeyD') ? 1 : 0);
    const rate = (steer === 0 || Math.sign(steer) !== Math.sign(i.steer || steer) ? 6.5 : 3.6) * s;
    i.steer = approach(i.steer, steer, rate * dt);
    i.throttle = approach(i.throttle, k.has('KeyW') ? 1 : 0, (k.has('KeyW') ? 5 : 9) * dt);
    i.brake = approach(i.brake, k.has('KeyS') ? 1 : 0, (k.has('KeyS') ? 6 : 10) * dt);
    i.handbrake = k.has('Space');
    i.autoGear = this.store.settings.autoGear;
  }

  // ---------- Состояния ----------
  action(a) {
    if (a === 'start' || a === 'restart') this.startRace();
    else if (a === 'settings') { this.back = this.state; this.setState('settings'); }
    else if (a === 'garage') this.setState('garage');
    else if (a === 'back') { if (this.state === 'settings') this.setState(this.back); else if (this.state === 'garage') this.setState('menu'); }
    else if (a === 'pause') { if (this.state === 'race') this.setState('pause'); }
    else if (a === 'resume') this.setState('race');
    else if (a === 'quit') { this.nav.clear(); this.car.place(GRID); this.particles.clear(); this.resetRace(); this.setState('menu'); }
    else if (a === 'map') { if (this.state === 'race' || this.state === 'pause') { this.setState('map'); this.mapView.center(this.car.x, this.car.z); this.ui.mapInfo(this.nav); } }
    else if (a === 'mapClear') { this.nav.clear(); this.ui.mapInfo(this.nav); }
    else if (a === 'mapIn') this.mapView.step(1.5);
    else if (a === 'mapOut') this.mapView.step(1 / 1.5);
    else if (a === 'mapMe') this.mapView.center(this.car.x, this.car.z, Math.max(2.6, this.mapView.zoom));
    else if (a === 'camera') this.showCam(this.rig.toggle());
    else if (a === 'dash') this.ui.nextDash();
    else if (a === 'resetGarage') this.ui.resetGarage();
  }

  showCam(v) { this.ui.text('camName', v === 'hood' ? 'Капот' : 'Сзади'); }

  setState(s) {
    this.state = s;
    if (s !== 'menu') this.ui.fade(false);
    if (s === 'menu') this.ui.menuInfo(this.track, this.store.best);
    if (s === 'menu' || s === 'garage') this.rig.setMode(s);
    if (s === 'race') this.rig.setMode('race');
    this.keys.clear();
    this.audio.setActive(s === 'race');
    this.ui.show(s);
  }

  // ---------- Гонка ----------
  resetRace() {
    this.race = { time: 0, lap: 1, next: 0, splits: [], last: 0, best: this.store.best, count: 3.4, running: false, clean: true };
    this.shown = -1; this.section = ''; this.wrongT = 0; this.stuckT = 0; this.gateA = null;
  }

  startRace() {
    this.resetRace();
    this.car.place(GRID); this.car.safe = []; if (this.nav.dest) this.nav.reroute(this.car);
    this.particles.clear(); this.ui.clearFlashes();
    Object.assign(this.input, { throttle: 0, brake: 0, steer: 0, hold: true });
    this.rig.snap = true;
    this.showCam(this.rig.view);
    this.markGantries();
    this.setState('race');
  }

  recover() {
    if (!this.race.running) return;
    this.car.recover(); this.gateA = null;
    this.rig.snap = true; this.stuckT = 0; if (this.nav.path) this.nav.reroute(this.car);
    this.particles.last = [null, null, null, null];
    this.ui.flash('toast', 'Машина на дороге', 1300);
  }

  markGantries() {
    const n = this.track.checkpoints.length;
    for (let c = 0; c < n; c++) this.track.setGate(c, c < this.race.next ? 'done' : c === this.race.next ? 'next' : 'idle');
  }

  updateRace(dt) {
    const r = this.race, car = this.car, T = this.track;
    if (!r.running) {
      r.count -= dt;
      const n = Math.ceil(r.count);
      if (n !== this.shown && n <= 3) {
        this.shown = n;
        if (n > 0) { this.ui.flash('count', String(n), 800); this.audio.beep(440, 0.16); }
        else { this.ui.flash('count', 'Газ!', 900); this.audio.beep(880, 0.45, 0.2); r.running = true; this.input.hold = false; }
      }
      return;
    }
    if (this.nav.update(car, dt, r.time)) { this.ui.flash('toast', 'Вы на месте', 3500, 'good'); this.audio.beep(990, 0.35, 0.16); }
    r.time += dt; r.auto = this.input.autoGear;

    // Отметки проходятся строго по порядку — срезать круг нельзя
    const cp = T.checkpoints[r.next], dx = car.x - T.x[cp], dz = car.z - T.z[cp];
    const ahead = dx * T.tx[cp] + dz * T.tz[cp], aside = Math.abs(dx * T.tz[cp] - dz * T.tx[cp]), was = this.gateA; this.gateA = ahead;
    if (was !== null && was < 0 && was > -12 && ahead >= 0 && aside < 16 && Math.abs(car.y - T.y[cp]) < 4) {
      this.gateA = null;
      const t = r.time, ref = r.best?.splits[r.next];
      r.splits.push(t);
      const delta = ref ? t - ref : null;
      const dText = delta === null ? '' : `  ${delta < 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)}`;
      if (cp === 0) this.finishLap(t);
      else {
        this.ui.flash('toast', `Сектор ${r.next + 1} из ${T.checkpoints.length}  ${formatTime(t, 2)}${dText}`, 2600, delta === null ? '' : delta < 0 ? 'good' : 'bad');
        this.audio.beep(660, 0.1, 0.1); r.next++;
      }
      this.markGantries();
    }

    // По городу можно ездить свободно: подсказки маршрута — только рядом с ним
    if ((this.near = (this.near || 0) + 1) % 12 === 0) {
      car.hint = T.nearest(car.x, car.z, T.dist > 45 || this.near % 120 === 0 ? -1 : car.hint, car.y); this.onRoute = T.dist < 14;
      const sec = T.sectionAt(car.hint);
      if (this.onRoute && !this.nav.path && sec !== this.section) { this.section = sec; if (car.hint < T.n - 8) this.ui.flash('section', sec, 2400); }
    }
    const along = T.tx[car.hint] * Math.sin(car.yaw) + T.tz[car.hint] * Math.cos(car.yaw);
    this.wrongT = this.onRoute && !this.nav.path && along < -0.6 && car.u > 6 ? this.wrongT + dt : Math.min(0, this.wrongT + dt);
    if (this.wrongT > 2.5) { this.ui.flash('toast', 'Маршрут идёт в другую сторону', 1800); this.wrongT = -14; }
    this.stuckT = car.speed < 1 && car.throttle > 0.5 && car.gear !== 0 ? this.stuckT + dt : 0;
    if (this.stuckT > 2.2) { this.ui.flash('toast', 'Застряли? R вернёт на дорогу', 1800); this.stuckT = 0; }
  }

  finishLap(t) {
    const r = this.race, isBest = !r.best || t < r.best.time;
    r.last = t;
    if (isBest) { r.best = this.store.best = { time: t, splits: r.splits }; saveStore(this.store); }
    this.ui.flash('toast', isBest ? `Лучший круг  ${formatTime(t, 2)}` : `Круг  ${formatTime(t, 2)}`, 5000, isBest ? 'good' : '');
    this.audio.beep(isBest ? 990 : 700, 0.4, 0.16);
    r.lap++; r.time = 0; r.next = 0; r.splits = [];
  }

  // ---------- Цикл ----------
  simulate(dt) {
    const live = this.state === 'race';
    if (live) this.readInput(dt);
    this.car.step(dt, live ? this.input : { throttle: 0, brake: 0, steer: 0, handbrake: false, hold: true });
    if (live) this.updateRace(dt);
  }

  handleEvents() {
    const car = this.car;
    for (const e of car.events.splice(0)) {
      if (this.state !== 'race') continue;
      if (e.type === 'deny') this.ui.flash('toast', e.text, 1500, 'bad');
      if (e.type === 'shift') e.rpm = car.rpm;
      if (e.type === 'hit') {
        this.rig.hit(e.power);
        this.particles.spark(e.x, e.y + 0.5, e.z, car.vx, car.vz, Math.round(6 + e.power * 30));
      }
      if (e.type === 'rub' && car.speed > 12 && Math.random() < 0.3) this.particles.spark(e.x, e.y + 0.5, e.z, car.vx, car.vz, 2);
      if (e.type === 'scrape') { this.rig.hit(0.12); if (car.speed > 15) this.particles.spark(car.x, car.y + 0.08, car.z, car.vx, car.vz, 3); }
      if (e.type === 'land') this.rig.hit(e.power * 0.4);
      this.audio.event(e);
    }
  }

  frame(now) {
    if (this.state === 'map') this.mapView.draw(this.car, now / 1000);
    requestAnimationFrame((t) => this.frame(t));
    const raw = (now - this.last) / 1000; this.last = now;
    const dt = clamp(raw, 0, 0.1);
    this.fps += ((1 / Math.max(raw, 0.001)) - this.fps) * 0.05;
    this.update(dt);
    this.renderer.info.reset();
    if (this.state !== 'map') this.night.render(this.rig.cam, this.rig.cam.position.y > 9.5 && this.car.view.pos.y > 5 ? this.car.view.pos.y : 0);
  }

  update(dt) {
    const paused = this.state === 'pause' || this.state === 'map' || (this.state === 'settings' && this.back === 'pause');
    if (!paused) {
      this.acc += dt;
      while (this.acc >= H) { this.simulate(H); this.acc -= H; if (this.state === 'pause') break; }
      this.handleEvents();
      this.car.render(clamp(this.acc / H, 0, 1), dt);
      if (this.state === 'race') this.particles.fromCar(this.car, dt);
      this.rig.update(dt, this.car);
      this.car.model.cabin.visible = !this.rig.hidesCabin;
      this.particles.update(dt, this.rig.cam, window.innerHeight, this.renderer.getPixelRatio());
      if (this.state === 'race') this.audio.update(this.car, this.rig.mode === 'hood');
    }
    this.night.update(this.rig.cam, this.car, dt); this.tick++;
    const lit = Math.min(0.42, 0.12 + this.night.level * 0.12); this.particles.mat.uniforms.lit.value.copy(this.night.key.color).lerp(WHITE, 0.55).multiplyScalar(lit);
    this.city.update(this.rig.cam.position, paused ? 0 : dt, this.tick); this.track.update(this.city.u.time.value);
    this.track.group.visible = !this.nav.path && ['race', 'pause', 'settings'].includes(this.state);
    if (this.state === 'race') {
      this.ui.updateHud(this.car, this.race);
      this.ui.drawMap(this.car, this.race.next, this.nav);
      if (this.tick % 6 === 0) this.ui.navHint(this.nav.path && this.nav.hint(this.car), this.nav.left);
      if (this.store.settings.telemetry && this.tick % 10 === 0) this.ui.telemetry(true, this.telemetryText());
    }
  }

  telemetryText() {
    const c = this.car, i = this.renderer.info.render, f = (v, d = 2) => v.toFixed(d).padStart(7);
    const surf = { asphalt: 'асфальт', curb: 'тротуар' }[c.loc.surface];
    return [`FPS     ${f(this.fps, 0)}`, `вызовы  ${f(i.calls, 0)}`, `треуг.  ${f(i.triangles / 1000, 0)}k`, c.P.electric ? `мощн. % ${f((c.powerK || 0) * 100, 0)}` : `об/мин  ${f(c.rpm, 0)}`,
      `прод. g ${f(c.axF / 9.81)}`, `бок. g  ${f(c.ayF / 9.81)}`, `занос°  ${f((c.beta * 180) / Math.PI, 1)}`, `крен°   ${f((c.roll * 180) / Math.PI, 1)}`,
      `нагруз. ${f(c.load)}`, `покрытие ${surf}`].join('\n');
  }
}

// Дать браузеру показать экран загрузки и подгрузить шрифт для надписей на трассе
const fontReady = document.fonts?.load ? Promise.race([document.fonts.load('italic 800 40px "Sofia Sans Extra Condensed"', 'СТАРТ Sector'), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
const loading = document.getElementById('loadingText');
Promise.all([loadCity((p) => { loading.textContent = `Строим город… ${Math.round(p * 100)}%`; }), fontReady.catch(() => {})]).then(([data]) => setTimeout(() => {
  try {
    const game = new Game(data);
    if (new URLSearchParams(location.search).has('debug')) window.game = game;
  } catch (err) {
    console.error(err);
    document.getElementById('loadingText').textContent = /WebGL/i.test(String(err)) ? 'Браузер не смог включить WebGL. Обновите его или включите аппаратное ускорение.' : `Ошибка запуска: ${err.message}`;
  }
}, 60)).catch((err) => { console.error(err); loading.textContent = `Не удалось загрузить город: ${err.message}. Проверьте папку assets/city и обновите страницу.`; });
