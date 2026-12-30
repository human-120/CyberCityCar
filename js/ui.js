// Меню, настройки, гараж, HUD и сохранение в localStorage.
import { STORAGE_KEY, DEFAULT_SETTINGS, DEFAULT_GARAGES, PAINTS, RIM_PAINTS, RIM_STYLES, CARS, TUNING, PRESETS, presetValues, clearanceRange } from './config.js';
import { meters } from './nav.js';
import { Dash, DASHES } from './dash.js';
import { setupRating } from './car.js';
import { clamp } from './util.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

export function loadStore() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { /* хранилище недоступно — играем без сохранения */ }
  const pick = (def, src) => Object.fromEntries(Object.entries(def).map(([k, v]) => [k, typeof src?.[k] === typeof v ? src[k] : v]));
  const lap = (b) => (b?.time > 0 && Array.isArray(b.splits) ? b : null);
  // У каждой машины свои настройки гаража и свой рекорд
  const store = {
    settings: pick(DEFAULT_SETTINGS, raw.settings), car: CARS[raw.car] ? raw.car : 'coupe', raw,
    garages: { coupe: pick(DEFAULT_GARAGES.coupe, raw.garage), taycan: pick(DEFAULT_GARAGES.taycan, raw.garageTaycan), pickup: pick(DEFAULT_GARAGES.pickup, raw.garagePickup) },
    bests: { coupe: lap(raw.bestCity), taycan: lap(raw.bestTaycan), pickup: lap(raw.bestPickup) },
    get garage() { return this.garages[this.car]; },
    get best() { return this.bests[this.car]; }, set best(v) { this.bests[this.car] = v; },
  };
  if (!DASHES[store.settings.dash]) store.settings.dash = DEFAULT_SETTINGS.dash;
  if (!['low', 'medium', 'high'].includes(store.settings.quality)) store.settings.quality = 'medium';
  store.settings.drawDistance = clamp(store.settings.drawDistance, 300, 2500);
  for (const id in store.garages) {
    const g = store.garages[id];
    if (!RIM_STYLES[g.rimStyle]) g.rimStyle = 0;
    for (const k of ['color', 'rimColor']) if (!/^#[0-9a-f]{6}$/i.test(g[k])) g[k] = DEFAULT_GARAGES[id][k];
  }
  return store;
}
export function saveStore(store) {
  // Лесная игра хранит своё в той же ячейке: чужие поля сохраняем как есть
  const { settings, car, garages, bests, raw } = store;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...raw, settings: { ...raw.settings, ...settings }, car, garage: garages.coupe, garageTaycan: garages.taycan, garagePickup: garages.pickup, bestCity: bests.coupe, bestTaycan: bests.taycan, bestPickup: bests.pickup })); } catch { /* приватный режим */ }
}

export const formatTime = (t, digits = 1) => {
  const f = 10 ** digits, r = Math.floor(t * f + 1e-6) / f, m = Math.floor(r / 60);
  return `${m}:${(r - m * 60).toFixed(digits).padStart(digits + 3, '0')}`;
};

const FMT = {
  pct: (v) => `${Math.round(v * 100)}%`,
  mm: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} мм`,
  dist: (v) => meters(v),
  deg: (v) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2).replace('.', ',')}°`,
};
const NAV_ICON = {
  left: 'M30 42V24a8 8 0 0 0-8-8H10M18 7l-9 9 9 9', right: 'M18 42V24a8 8 0 0 1 8-8h12M30 7l9 9-9 9', back: 'M34 42V18a10 10 0 0 0-20 0v14M6 24l8 9 8-9',
  up: 'M8 40l28-26M22 11h16v16', down: 'M8 10l28 26M22 38h16V22', flag: 'M24 42V8M13 19L24 8l11 11',
};
FMT.tread = (v) => ['Дорожный', 'Всесезонный', 'Универсальный', 'Внедорожный', 'Грязевой'][Math.round(v * 4)];
const QUALITY_NOTE = {
  low: 'Без отражений и свечения, меньше мелочей на улицах — для слабых компьютеров.',
  medium: 'Отражения в мокром асфальте, свечение неона, плотность пикселей до 1,5.',
  high: 'Чёткие отражения, все мелочи улиц, густой дым, плотность пикселей до 2.',
};

export class UI {
  constructor(store, on) {
    this.store = store; this.on = on; this.cache = {};
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) { b.blur(); on.action(b.dataset.act); }
    });
    // Мышь и клавиатура подсвечивают один и тот же пункт
    for (const b of $$('.menu button')) b.addEventListener('pointerenter', () => b.focus({ preventScroll: true }));
    this.bindSettings(); this.bindGarage(); this.buildDial();
    this.timers = {};
  }

  get screen() { return document.body.dataset.screen; }
  show(name) {
    document.body.dataset.screen = name;
    if (name !== 'race') this.focusFirst();
    if (name === 'settings') for (const el of $$('#dashes label')) Dash.preview(el.querySelector('canvas'), el.querySelector('input').value);
  }
  focusFirst() { $(`#screen-${this.screen} button`)?.focus({ preventScroll: true }); }

  // Стрелки ходят по пунктам меню
  menuKey(code) {
    if (this.screen !== 'menu' && this.screen !== 'pause') return false;
    const d = code === 'ArrowDown' || code === 'KeyS' ? 1 : code === 'ArrowUp' || code === 'KeyW' ? -1 : 0;
    if (!d) return false;
    const list = $$(`#screen-${this.screen} .menu button`), i = list.indexOf(document.activeElement);
    list[(i + d + list.length) % list.length].focus();
    return true;
  }

  paintRange(el, v) {
    el.style.setProperty('--fill', `${((v - el.min) / (el.max - el.min)) * 100}%`);
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = FMT[el.dataset.fmt](v);
  }

  bindSettings() {
    $('#dashes').innerHTML = Object.entries(DASHES).map(([id, d]) => `<label><input type="radio" name="dash" value="${id}" data-set="dash"><canvas aria-hidden="true"></canvas><span>${d.name}</span><small>${d.place}</small></label>`).join('');
    this.dash = new Dash($('#dash'));
    this.syncSettings();
    for (const el of $$('[data-set]')) {
      el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
        const k = el.dataset.set;
        this.store.settings[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
        this.syncSettings(); saveStore(this.store); this.on.settings(k);
      });
    }
  }
  syncSettings() {
    const s = this.store.settings;
    for (const el of $$('[data-set]')) {
      const v = s[el.dataset.set];
      if (el.type === 'checkbox') el.checked = v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else { el.value = v; this.paintRange(el, v); }
    }
    if (this.dash.style !== s.dash || !document.body.dataset.dash) this.dash.set(s.dash);
    $('#qualityNote').textContent = QUALITY_NOTE[s.quality];
  }

  selectCar(id) { this.store.car = id; saveStore(this.store); this.syncGarage(); this.buildDial(); this.on.car(id); }

  // Следующий вид приборов — клавиша V
  nextDash() {
    const ids = Object.keys(DASHES), s = this.store.settings;
    s.dash = ids[(ids.indexOf(s.dash) + 1) % ids.length]; this.syncSettings(); saveStore(this.store);
    this.flash('toast', `Приборы: ${DASHES[s.dash].name.toLowerCase()}`, 1200);
  }

  bindGarage() {
    $('#presets').innerHTML = Object.entries(PRESETS).map(([id, p]) => `<label><input type="radio" name="preset" value="${id}"><span>${p.name}</span></label>`).join('');
    for (const el of $$('[name="preset"]')) el.addEventListener('change', () => { Object.assign(this.store.garage, presetValues(el.value, this.store.car)); this.syncGarage(); saveStore(this.store); this.on.preset(); });
    $('#cars').innerHTML = Object.entries(CARS).map(([id, c]) => `<label><input type="radio" name="car" value="${id}"><span>${c.name}</span></label>`).join('');
    for (const el of $$('[name="car"]')) el.addEventListener('change', () => this.selectCar(el.value));
    const swatch = (list, key, host) => {
      for (const [hex, name] of list) {
        const b = document.createElement('button');
        b.type = 'button'; b.style.background = hex; b.title = name; b.setAttribute('aria-label', name); b.dataset.hex = hex; b.dataset.key = key;
        b.onclick = () => this.setCar(key, hex);
        $(host).append(b);
      }
    };
    swatch(PAINTS, 'color', '#paints'); swatch(RIM_PAINTS, 'rimColor', '#rimPaints');
    $('#rims').innerHTML = RIM_STYLES.map((n, i) => `<label><input type="radio" name="rim" value="${i}" data-car="rimStyle"><span>${n}</span></label>`).join('');
    for (const el of $$('[data-car]')) {
      el.addEventListener(el.type === 'radio' ? 'change' : 'input', () => this.setCar(el.dataset.car, el.type === 'color' ? el.value : +el.value));
    }
    this.syncGarage();
  }
  setCar(k, v) { this.store.garage[k] = v; this.syncGarage(); saveStore(this.store); this.on.garage(k); }
  resetGarage() { Object.assign(this.store.garage, DEFAULT_GARAGES[this.store.car]); this.syncGarage(); saveStore(this.store); this.on.garage('clearance'); }
  syncGarage() {
    const g = this.store.garage;
    for (const el of $$('[name="car"]')) el.checked = el.value === this.store.car;
    $('#carNote').textContent = CARS[this.store.car].note;
    const [lo, hi] = clearanceRange(this.store.car), cl = $('[data-car="clearance"]'); cl.min = lo; cl.max = hi;
    // Какая готовая настройка сейчас стоит
    const cur = Object.keys(PRESETS).find((p) => { const v = presetValues(p, this.store.car); return TUNING.every((k) => Math.abs(v[k] - g[k]) < 1e-6); });
    for (const el of $$('[name="preset"]')) el.checked = el.value === cur;
    $('#presetNote').textContent = cur ? PRESETS[cur].note : 'Своя настройка: ползунки ниже изменены вручную.';
    for (const el of $$('[data-car]')) {
      const v = g[el.dataset.car];
      if (el.type === 'radio') el.checked = +el.value === v;
      else { el.value = v; if (el.type === 'range') this.paintRange(el, v); }
    }
    for (const b of $$('.swatches button')) b.setAttribute('aria-pressed', String(g[b.dataset.key].toLowerCase() === b.dataset.hex));
    const r = setupRating(g, CARS[this.store.car]);
    for (const k in r) $(`#rate-${k}`).style.width = `${r[k] * 100}%`;
  }

  menuInfo(track, best) {
    $('#menuLength').textContent = `${(track.length / 1000).toFixed(1).replace('.', ',')} км`;
    $('#menuBest').textContent = best ? `Лучший круг ${formatTime(best.time, 2)}.` : 'Лучшего круга пока нет.';
  }

  fade(on) { $('#fade').classList.toggle('on', on); }

  // ---------- HUD ----------
  buildDial() {
    const C = 110, R = 92, A0 = 140, SW = 260, pt = (a, r) => [C + Math.cos((a * Math.PI) / 180) * r, C + Math.sin((a * Math.PI) / 180) * r].map((v) => v.toFixed(2));
    const arc = (f0, f1) => { const a = A0 + SW * f0, b = A0 + SW * f1; return `M${pt(a, R)}A${R} ${R} 0 ${b - a > 180 ? 1 : 0} 1 ${pt(b, R)}`; };
    const spec = CARS[this.store.car], max = spec.maxRpm, ev = !!spec.electric;
    $('#tachBg').setAttribute('d', arc(0, 1)); $('#tachRed').setAttribute('d', ev ? '' : arc(spec.redline / max, 1)); $('#tachFg').setAttribute('d', arc(0, 1));
    this.tach = $('#tachFg'); this.tachLen = (Math.PI * R * SW) / 180;
    this.tach.style.strokeDasharray = `0 ${this.tachLen}`;
    let t = '';
    // Тахометр у бензиновой машины, мощность в процентах — у электрической
    for (let k = 0; k <= (ev ? 5 : Math.floor(max / 1000)); k++) { const [x, y] = pt(A0 + (ev ? (SW * k) / 5 : (SW * k * 1000) / max), 74); t += `<text x="${x}" y="${y}">${ev ? k * 20 : k}</text>`; }
    $('#ticks').innerHTML = t;
    $('#gears').innerHTML = (ev ? ['R', 'D'] : ['R', 'N', 1, 2, 3, 4, 5, 6]).map((g) => `<li data-g="${g}">${g}</li>`).join('');
    this.gearEls = $$('#gears li');
    this.el = Object.fromEntries(['gear', 'speed', 'lapTime', 'lapNo', 'lapInfo', 'gearHint', 'dashHint', 'section', 'toast', 'count', 'telemetry', 'camName'].map((k) => [k, $(`#${k}`)]));
    this.dial = $('.dial'); this.dial.classList.toggle('ev', ev); this.cache = {};
  }

  text(k, v) { if (this.cache[k] !== v) { this.cache[k] = v; this.el[k].textContent = v; } }

  updateHud(car, race) {
    this.dash.update(car);
    const g = car.gearName();
    this.text('gear', g);
    if (this.cache.g !== g) { this.cache.g = g; this.gearEls.forEach((e) => e.classList.toggle('on', e.dataset.g === g)); }
    this.text('speed', String(Math.round(car.kmh)));
    this.tach.style.strokeDasharray = `${(this.tachLen * clamp(car.P.electric ? Math.abs(car.powerK || 0) : car.rpm / car.P.maxRpm, 0, 1)).toFixed(1)} 999`;
    this.dial.classList.toggle('regen', !!car.P.electric && car.powerK < -0.02);
    this.dial.classList.toggle('shift', !car.P.electric && car.rpm > car.P.redline - 250 && car.gear !== 0);
    this.text('lapTime', formatTime(race.time));
    this.text('lapNo', `Круг ${race.lap}`);
    this.text('lapInfo', [race.last && `Прошлый ${formatTime(race.last, 2)}`, race.best && `Лучший ${formatTime(race.best.time, 2)}`].filter(Boolean).join('\n'));
    const hint = car.gear < 0 ? `Задняя: W едет назад, S тормозит${car.P.electric ? ', ↑ — вперёд' : ''}` : car.P.electric ? '' : car.gear === 0 ? 'Нейтраль: ↑ включит 1, ↓ включит R'
      : car.rpm > car.P.redline - 250 && car.gear < 6 && !race.auto ? '↑ следующая передача'
      : car.gear > 1 && car.rpm < car.P.limiter * 0.29 && car.throttle > 0.5 && !race.auto ? '↓ понизьте передачу' : '';
    this.text('gearHint', hint); this.text('dashHint', hint);
  }

  flash(k, text, ms, kind = '') {
    const e = this.el[k];
    e.textContent = text; this.cache[k] = text; e.dataset.kind = kind; e.classList.add('on');
    clearTimeout(this.timers[k]);
    this.timers[k] = setTimeout(() => e.classList.remove('on'), ms);
  }
  clearFlashes() { for (const k of ['section', 'toast', 'count']) this.el[k].classList.remove('on'); }

  telemetry(on, lines) {
    this.el.telemetry.classList.toggle('on', on);
    if (on && lines) this.el.telemetry.textContent = lines;
  }

  // ---------- Навигатор ----------
  navHint(h, left) {
    const on = !!h; if (this.cache.nav !== on) { this.cache.nav = on; $('#nav').classList.toggle('on', on); } if (!on) return;
    if (this.cache.icon !== h.icon) { this.cache.icon = h.icon; $('#navIcon').innerHTML = `<path d="${NAV_ICON[h.icon]}"/>`; }
    const t = h.dist > 0 ? `${h.text} через ${meters(h.dist)}` : h.text; if (this.cache.navT !== t) { this.cache.navT = t; $('#navText').textContent = h.icon === 'flag' ? h.text : t; }
    const l = `До точки ${meters(left)}`; if (this.cache.navL !== l) { this.cache.navL = l; $('#navLeft').textContent = l; }
  }
  mapInfo(nav, note) { $('#mapInfo').textContent = nav.path ? `Маршрут построен: ${meters(nav.left)}.${note ? ` ${note}` : ''}` : 'Нажмите на карту, куда хотите приехать.'; $('#mapClear').disabled = !nav.path; $('#mapGo').textContent = nav.path ? 'Поехали' : 'Закрыть карту'; }

  // ---------- Мини-карта ----------
  // Окрестности машины, курс всегда вверх: улицы, эстакада, маршрут и следующая отметка
  initMap(route) {
    const cv = $('#map'), im = route.city.map, half = route.city.half, k = im.width / (2 * half);
    this.map = { ctx: cv.getContext('2d'), W: cv.width, H: cv.height, im, k, route, px: (x, z) => [(x + half) * k, (z + half) * k] };
    const path = this.map.path = new Path2D();
    for (let i = 0; i < route.n; i += 2) path.lineTo(...this.map.px(route.x[i], route.z[i]));
    path.closePath();
  }
  drawMap(car, next, nav) {
    const { ctx, W, H, im, k, route, px, path } = this.map, z = W / 440 / k * 1.0, cx = W / 2, cy = H * 0.62;
    const a = -Math.PI / 2 - Math.atan2(Math.cos(car.yaw), Math.sin(car.yaw)), [x, y] = px(car.x, car.z);
    ctx.save(); ctx.clearRect(0, 0, W, H); ctx.beginPath(); ctx.roundRect(0, 0, W, H, 14); ctx.clip(); ctx.fillStyle = '#0d0a18'; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(a); ctx.scale(z, z); ctx.translate(-x, -y); ctx.drawImage(im, 0, 0);
    ctx.lineJoin = 'round';
    if (nav.path) {
      ctx.beginPath(); ctx.lineTo(x, y); for (const p of nav.path) if (p.s > nav.at) ctx.lineTo(...px(p.x, p.z));
      ctx.strokeStyle = '#06130d'; ctx.lineWidth = 13 / z; ctx.stroke(); ctx.strokeStyle = '#35e08a'; ctx.lineWidth = 8 / z; ctx.stroke();
    } else { ctx.strokeStyle = '#ffc21a'; ctx.lineWidth = 5 / z; ctx.stroke(path); }
    ctx.restore();
    // Отметка: на карте или стрелкой у края
    const i = route.checkpoints[next], [gx, gy] = nav.path ? px(nav.dest.x, nav.dest.z) : px(route.x[i], route.z[i]), c = Math.cos(a) * z, s = Math.sin(a) * z;
    let mx = (gx - x) * c - (gy - y) * s, my = (gx - x) * s + (gy - y) * c; const f = Math.min(1, (mx < 0 ? cx - 14 : W - cx - 14) / (Math.abs(mx) || 1), (my < 0 ? cy - 14 : H - cy - 14) / (Math.abs(my) || 1)); mx *= f; my *= f;
    ctx.beginPath(); ctx.arc(cx + mx, cy + my, f < 1 ? 8 : 10, 0, 7); ctx.fillStyle = '#e23a2c'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#f2f1ec'; ctx.stroke();
    ctx.translate(cx, cy); ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(11, 12); ctx.lineTo(0, 6); ctx.lineTo(-11, 12); ctx.closePath();
    ctx.fillStyle = '#f2f1ec'; ctx.strokeStyle = '#14181c'; ctx.lineWidth = 3; ctx.stroke(); ctx.fill(); ctx.restore();
  }
}
