// Все настраиваемые числа игры собраны здесь.

export const STORAGE_KEY = 'gruenring.v1';

export const DEFAULT_SETTINGS = {
  engineVolume: 0.7,
  musicVolume: 0.35,
  musicOn: true,
  quality: 'medium',
  sensitivity: 1,
  telemetry: false,
  autoGear: false,
  drawDistance: 2200,   // м
};

export const DEFAULT_GARAGE = {
  color: '#c4261d',
  rimStyle: 0,
  rimColor: '#b9bec4',
  clearance: 0,     // мм относительно заводского
  stiffness: 1,     // множитель
  damping: 1,       // множитель
  camber: -1.5,     // градусы
  trackWidth: 0,    // мм на сторону
};

export const PAINTS = [
  ['#c4261d', 'Красный'], ['#e8e6df', 'Белый'], ['#14171b', 'Чёрный'], ['#f2b705', 'Жёлтый'],
  ['#1f5fbf', 'Синий'], ['#1e6b46', 'Зелёный'], ['#e5641c', 'Оранжевый'], ['#7d8790', 'Серебро'],
  ['#5b2a86', 'Фиолетовый'], ['#7fb8c9', 'Голубой'],
];

export const RIM_PAINTS = [
  ['#b9bec4', 'Серебро'], ['#1b1d20', 'Чёрный'], ['#b08a45', 'Бронза'], ['#e9e9e6', 'Белый'],
];

export const RIM_STYLES = ['5 спиц', '10 спиц', 'Турбодиск'];

// reflect — размер отражённого кадра относительно экрана, props — дальность мелочей на улицах
export const QUALITY = {
  low:    { pixelRatio: 1,   bloom: false, reflect: 0,    props: 0.55, particles: 90 },
  medium: { pixelRatio: 1.5, bloom: true,  reflect: 0.4,  props: 0.85, particles: 260 },
  high:   { pixelRatio: 2,   bloom: true,  reflect: 0.55, props: 1.2,  particles: 600 },
};

export const CAR = {
  name: 'Купе GR', note: 'Бензин, задний привод, 6 передач',
  cg: 0.48,             // высота центра масс, м
  mass: 1350,
  inertia: 1950,
  frontAxle: 1.35,      // от центра масс, м
  rearAxle: 1.25,
  halfTrack: 0.8,
  wheelRadius: 0.34,
  halfWidth: 0.95,
  halfLength: 2.25,
  dragArea: 0.5,
  downforce: 0.95,
  brakeForce: 19500,
  gripAsphalt: 1.34,
  gripCurb: 1.22,
  gripGrass: 0.6,
  maxSteer: 0.6,
  // Трансмиссия
  gears: [0, 3.4, 2.25, 1.65, 1.28, 1.03, 0.85],
  reverse: 3.3,
  finalDrive: 3.7,
  torque: 440,
  idle: 950,
  redline: 7600,
  limiter: 8000,
  maxRpm: 8500,
  shiftTime: 0.16,
};

// Электромобиль: передач нет (только D и R), тяга с места, полный привод, рекуперация при отпущенном газе
export const TAYCAN = {
  name: 'Porsche Taycan', note: 'Электро, полный привод, без передач и звука мотора',
  electric: true,
  mass: 2250,
  inertia: 3500,
  cg: 0.41,
  frontAxle: 1.48,
  rearAxle: 1.42,
  halfTrack: 0.845,
  wheelRadius: 0.355,
  halfWidth: 0.99,
  halfLength: 2.48,
  dragArea: 0.34,
  downforce: 0.6,
  brakeForce: 33000,
  maxSteer: 0.6,
  power: 560000,        // Вт
  maxForce: 25500,      // Н на колёсах
  awd: 0.42,            // доля тяги на передней оси
  topSpeed: 72.2,       // м/с, 260 км/ч
  reverseSpeed: 12,
  idle: 0,
  maxRpm: 1, redline: 9, limiter: 9,
};
export const CARS = { coupe: CAR, taycan: TAYCAN };
export const DEFAULT_GARAGES = {
  coupe: DEFAULT_GARAGE,
  taycan: { ...DEFAULT_GARAGE, color: '#e8e6df', rimStyle: 2 },
};

// Кольцо по городу. Точки — координаты Blender [x, y, радиус скругления], движение правостороннее.
// Высоту маршрут берёт с полотна сам, поэтому съезды и эстакаду отдельно описывать не нужно.
export const ROUTE = {
  step: 2.5,
  checkpoints: 8,
  points: [
    [76, -52], [76, 42.5, 15], [-372.5, 42.5, 13], [-372.5, -122.65, 15],
    [-74, -122.65, 90], [-30, -116.4, 90], [496.4, -116.4, 66.4], [496.4, 476.4, 66.4],
    [-32, 476.4, 90], [-76, 482.65, 90], [-505.4, 482.65, 16], [-505.4, -256, 16], [76, -256, 14],
  ],
  sections: [
    [76, -50, 'Проспект Башни'], [40, 42.5, 'Рынок фонарей'], [-372.5, 20, 'Красные ворота'], [-330, -122.65, 'Южный проспект'],
    [-120, -122.65, 'Эстакада'], [496.4, 60, 'Пирамида'], [400, 476.4, 'Северная эстакада'], [-200, 482.65, 'Жилые кварталы'],
    [-505.4, 330, 'Арена'], [-480, -256, 'Набережная'],
  ],
};

// Сетка улиц для навигатора: осевые линии в координатах Blender. Участки без асфальта отбрасываются сами
export const STREETS = {
  xs: [-800, -640, -500, -370, -230, -90, 70, 210, 340, 490, 640, 800],
  ys: [-800, -660, -520, -390, -250, -110, 40, 180, 320, 470, 630, 800],
  corner: 712, cornerR: 88,                                    // скругление внешнего кольца
  highway: { x0: -500, x1: 490, y0: -110, y1: 470, r: 60 },    // осевая эстакады
  // Съезды: [низ x, y, верх x, y, точка слияния x, y, вверх?]
  ramps: [
    [-205, -122.65, -75, -122.65, -30, -110, true], [328, -122.65, 198, -122.65, 150, -110, false],
    [325, 482.65, 195, 482.65, 150, 470, true], [-211, 482.65, -81, 482.65, -35, 470, false],
    [502.65, 54, 502.65, 184, 490, 230, true], [-512.65, 54, -512.65, 184, -500, 230, false],
  ],
};
export const PLACES = [
  [70, 180, 'Главная башня'], [650, 180, 'Пирамида'], [-598, 251, 'Арена'], [-732, 251, 'Дрифт'], [-300, -30, 'Рынок'],
  [275, -205, 'Колесо обозрения'], [-230, -730, 'Порт'], [380, -600, 'Заводы'], [-300, 640, 'Жилые кварталы'], [640, 560, 'Бизнес-центр'],
  [0, -320, 'Река'], [-570, -320, 'Река'], [570, -320, 'Река'],
];
