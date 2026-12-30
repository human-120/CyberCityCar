// Весь звук синтезируется кодом: двигатель, шины, ветер, удары, фоновая музыка.
import { clamp, smoothstep, mulberry } from './util.js';

const midi = (n) => 440 * 2 ** ((n - 69) / 12);

export class GameAudio {
  constructor(settings) { this.settings = { ...settings }; this.ctx = null; this.active = false; }

  // Браузер разрешает звук только после действия пользователя
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.build();
    }
    if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume();
  }

  suspend(on) { if (this.ctx) (on ? this.ctx.suspend() : this.ctx.resume()); }

  gain(v, to) { const g = this.ctx.createGain(); g.gain.value = v; g.connect(to); return g; }

  loop(buffer, to) { const s = this.ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(to); s.start(); return s; }

  filter(type, f, q, to) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; }

  build() {
    const c = this.ctx;
    this.master = c.createDynamicsCompressor();
    this.master.threshold.value = -14; this.master.ratio.value = 5;
    this.master.connect(c.destination);
    this.sfx = this.gain(0, this.master);
    this.music = this.gain(0, this.master);

    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0), rnd = mulberry(3);
    for (let i = 0; i < len; i++) d[i] = rnd() * 2 - 1;

    // Двигатель: зацикленные записи рабочих тактов, скорость воспроизведения = обороты
    this.engineBus = this.gain(0, this.sfx);
    this.engineLP = this.filter('lowpass', 1200, 0.7, this.engineBus);
    const ws = c.createWaveShaper(), cv = new Float32Array(513);
    for (let i = 0; i <= 512; i++) { const x = (i / 256) - 1; cv[i] = Math.tanh(x * 2.4) / Math.tanh(2.4); }
    ws.curve = cv; ws.connect(this.engineLP);
    this.layers = [
      { rpm: 2200, tone: [92, 185, 330], noise: 0.22 },
      { rpm: 5600, tone: [205, 410, 890], noise: 0.35 },
    ].map((o) => {
      const g = this.gain(0, ws);
      return { ...o, g, src: this.loop(this.engineBuffer(o), g) };
    });
    this.intakeG = this.gain(0, this.engineBus);
    this.intakeF = this.filter('bandpass', 600, 1.1, this.intakeG);
    this.loop(this.noise, this.intakeF);

    // Шины: резонансный шум + дрожащий тон
    this.tireG = this.gain(0, this.sfx);
    this.tireF = this.filter('bandpass', 1100, 5, this.tireG);
    this.tireF2 = this.filter('bandpass', 1750, 9, this.gain(0.5, this.tireG));
    this.loop(this.noise, this.tireF); this.loop(this.noise, this.tireF2);
    this.squealG = this.gain(0, this.sfx);
    const sq = this.filter('bandpass', 1300, 2.2, this.squealG);
    this.squeal = [0, 1].map((i) => { const o = c.createOscillator(); o.type = i ? 'triangle' : 'sawtooth'; o.frequency.value = 760; o.connect(sq); o.start(); return o; });

    this.windG = this.gain(0, this.sfx);
    this.windF = this.filter('bandpass', 420, 0.5, this.windG);
    this.loop(this.noise, this.windF);
    this.rumbleG = this.gain(0, this.sfx);
    this.rumbleF = this.filter('lowpass', 160, 1, this.rumbleG);
    this.loop(this.noise, this.rumbleF);

    this.buildMusic();
    this.setVolumes(this.settings);
  }

  engineBuffer({ rpm, tone, noise }) {
    const sr = this.ctx.sampleRate, cycle = 120 / rpm, cycles = 14, n = Math.round(cycle * cycles * sr);
    const buf = this.ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), rnd = mulberry(rpm);
    const cyl = 6, amp = [1, 0.82, 0.94, 0.78, 1.02, 0.86], shift = [0, 0.012, -0.008, 0.015, -0.012, 0.006];
    for (let k = 0; k < cycles * cyl; k++) {
      const c = k % cyl, t0 = ((k + shift[c] * cyl) / cyl) * cycle, a = amp[c] * (0.94 + rnd() * 0.12);
      const start = Math.round(t0 * sr), dur = Math.round(cycle * 0.9 * sr), tau = cycle / 7;
      let lp = 0;
      for (let i = 0; i < dur; i++) {
        const t = i / sr, e = Math.exp(-t / tau) * Math.min(1, t * 2200);
        lp += ((rnd() * 2 - 1) - lp) * 0.35;
        const s = Math.sin(6.283 * tone[0] * t) + 0.55 * Math.sin(6.283 * tone[1] * t + 0.6) + 0.32 * Math.sin(6.283 * tone[2] * t + 1.1) + lp * noise * 2;
        d[(((start + i) % n) + n) % n] += s * e * a;
      }
    }
    let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] /= peak;
    return buf;
  }

  setVolumes(s) {
    Object.assign(this.settings, s);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfx.gain.setTargetAtTime(this.active ? this.settings.engineVolume ** 1.4 : this.uiLevel(), t, 0.08);
    this.music.gain.setTargetAtTime(this.settings.musicOn ? 0.75 * this.settings.musicVolume ** 1.4 : 0, t, 0.15);
  }
  uiLevel() { return this.settings.engineVolume ** 1.4 * 0.6; }

  // Звук машины слышен только в заезде
  setActive(on) { this.active = on; if (this.ctx) { this.setVolumes({}); if (!on) for (const g of [this.engineBus, this.tireG, this.squealG, this.windG, this.rumbleG]) g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06); } }

  update(car, hood) {
    if (!this.ctx || !this.active) return;
    const t = this.ctx.currentTime, set = (p, v, k = 0.03) => p.setTargetAtTime(v, t, k);
    const rpm = car.rpm, thr = car.limiting ? 0 : car.shiftT > 0 ? 0.15 : car.throttle, n = rpm / (car.P.limiter || 8000);
    for (const l of this.layers) set(l.src.playbackRate, (rpm / l.rpm) * (car.P.voice || 1), 0.02);
    const hi = smoothstep(0.32, 0.65, n);
    set(this.layers[0].g.gain, (1 - hi) * 0.9); set(this.layers[1].g.gain, hi * 0.85);
    set(this.engineLP.frequency, 380 + n * 2100 + thr * (900 + n * 4200) + (hood ? 500 : 0));
    set(this.engineBus.gain, car.P.electric ? 0 : 0.2 + 0.17 * n + thr * 0.24);     // электромобиль едет без звука мотора
    set(this.intakeF.frequency, 300 + n * 1500); set(this.intakeG.gain, thr * n * 0.22);

    const slip = Math.max(car.slipR, car.slipF * 0.8);
    const paved = 1 - car.wheelsOnGrass / 4, v = car.speed;
    const sq = smoothstep(0.22, 0.8, slip) * paved;
    const pitch = 640 + Math.min(v, 45) * 9 + Math.sin(t * 23) * 22 + Math.sin(t * 57) * 14;
    set(this.squeal[0].frequency, pitch); set(this.squeal[1].frequency, pitch * 1.504);
    set(this.squealG.gain, sq * 0.075, 0.05);
    set(this.tireF.frequency, 900 + v * 9); set(this.tireF2.frequency, 1500 + v * 12);
    set(this.tireG.gain, sq * 0.6 + smoothstep(5, 60, v) * 0.03, 0.05);
    set(this.windG.gain, smoothstep(12, 85, v) ** 1.5 * (hood ? 0.34 : 0.24), 0.1); set(this.windF.frequency, 300 + v * 11);
    const curb = car.wheels.some((w) => w.s.surface === 'curb');
    set(this.rumbleG.gain, smoothstep(1, 18, v) * ((car.wheelsOnGrass / 4) * 1.1 + (curb ? 0.9 : 0)) * (car.airborne ? 0 : 1), 0.04);
    set(this.rumbleF.frequency, curb ? 210 + v * 3 : 150);
  }

  burst({ type = 'lowpass', f = 300, q = 1, vol = 0.5, dur = 0.2, f2 = f }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, g = this.ctx.createGain(), b = this.filter(type, f, q, g), s = this.ctx.createBufferSource();
    b.frequency.exponentialRampToValueAtTime(Math.max(30, f2), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.buffer = this.noise; s.connect(b); g.connect(this.sfx); s.start(t, Math.random() * 1.5, dur + 0.05);
  }

  beep(f, dur = 0.12, vol = 0.16, type = 'triangle') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.gain(0, this.sfx);
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); o.start(t); o.stop(t + dur + 0.02);
  }

  event(e) {
    if (e.type === 'shift') { this.burst({ f: 900, f2: 200, vol: 0.22, dur: 0.07 }); if (e.dir > 0 && e.rpm > 5500) this.burst({ type: 'bandpass', f: 380, f2: 120, q: 0.9, vol: 0.7, dur: 0.13 }); }
    else if (e.type === 'deny') this.beep(180, 0.14, 0.12, 'square');
    else if (e.type === 'hit') { this.burst({ f: 700, f2: 90, vol: 0.5 + e.power, dur: 0.18 + e.power * 0.3 }); this.burst({ type: 'bandpass', f: 2400, f2: 900, q: 4, vol: 0.25 + e.power * 0.5, dur: 0.25 }); }
    else if (e.type === 'rub') this.burst({ type: 'bandpass', f: 1900, q: 3, vol: 0.09, dur: 0.06 });
    else if (e.type === 'land') this.burst({ f: 240, f2: 60, vol: 0.5 * e.power + 0.2, dur: 0.18 });
    else if (e.type === 'scrape') this.burst({ type: 'bandpass', f: 1300, q: 2, vol: 0.12, dur: 0.08 });
  }

  // ---------- Музыка: спокойный синтвейв, 4 аккорда ----------
  buildMusic() {
    const c = this.ctx;
    this.delay = c.createDelay(1); this.delay.delayTime.value = 0.42;
    const fb = this.gain(0.34, this.delay), wet = this.gain(0.3, this.music);
    this.delay.connect(fb); this.delay.connect(wet);
    this.padF = this.filter('lowpass', 700, 0.6, this.music);
    this.beat = 0; this.next = c.currentTime + 0.1;
    this.chords = [[45, 57, 60, 64, 67], [41, 53, 57, 60, 64], [48, 55, 60, 64, 71], [43, 55, 59, 62, 69]];
    setInterval(() => this.schedule(), 80);
  }

  schedule() {
    const c = this.ctx;
    if (c.state !== 'running') return;
    if (!this.settings.musicOn || this.settings.musicVolume <= 0) { this.next = c.currentTime + 0.1; return; }
    if (this.next < c.currentTime - 0.5) this.next = c.currentTime + 0.05;
    const s16 = 60 / 104 / 4;
    while (this.next < c.currentTime + 0.3) {
      const b = this.beat, bar = Math.floor(b / 16), st = b % 16, ch = this.chords[Math.floor(bar / 2) % 4], t = this.next;
      const part = Math.floor(bar / 8) % 4;               // 0 — вступление, дальше слои добавляются
      if (st === 0 && bar % 2 === 0) for (const n of ch.slice(1)) this.pad(midi(n), t, s16 * 32);
      if (st % 2 === 0 && part > 0) this.note(midi(ch[0] - (st === 14 ? 0 : 12)), t, s16 * 1.7, 'sawtooth', 0.16, 420);
      const arp = [1, 3, 2, 4, 3, 2, 4, 1][(b + bar) % 8];
      if (part !== 0 || st % 4 === 0) this.note(midi(ch[arp] + 12), t, s16 * 1.4, 'triangle', part === 3 ? 0.075 : 0.055, 2600, true);
      if (part > 0 && st % 4 === 0) this.kick(t);
      if (part > 1 && st % 8 === 4) this.hat(t, 0.14, 1500, 0.14);
      if (part > 0 && st % 4 === 2) this.hat(t, 0.05, 7500, 0.04);
      this.beat++; this.next += s16;
    }
  }

  note(f, t, dur, type, vol, cut, echo = false) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), l = this.filter('lowpass', cut, 1, g);
    o.type = type; o.frequency.value = f; o.connect(l);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    g.connect(this.music); if (echo) g.connect(this.delay);
    o.start(t); o.stop(t + dur + 0.02);
  }

  pad(f, t, dur) {
    const c = this.ctx, g = c.createGain(); g.connect(this.padF);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.045, t + dur * 0.3); g.gain.setValueAtTime(0.045, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur * 1.1);
    for (const d of [-7, 6]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d; o.connect(g); o.start(t); o.stop(t + dur * 1.12); }
  }

  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.42, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.26);
  }

  hat(t, vol, f, dur) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(), h = this.filter('highpass', f, 0.7, g);
    s.buffer = this.noise; s.connect(h); g.connect(this.music);
    g.gain.setValueAtTime(clamp(vol, 0, 1), t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.start(t, Math.random(), dur + 0.02);
  }
}
