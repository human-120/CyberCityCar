"""Собирает город из neon_city.blend в файлы для браузера (папка assets/city).
Сам .blend только читается и не сохраняется. Запуск из папки игры:
/Applications/Blender.app/Contents/MacOS/Blender -b neon_city.blend --python tools/export_city.py
"""
import bpy, json, math, os, re, sys
from collections import defaultdict
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'city')
os.makedirs(OUT, exist_ok=True)
TILE, FAR = 275.0, 830.0           # размер куска города; дальше FAR — фон
HALF = 830.0                       # половина стороны карты света
MOVING = ('Аэрокар', 'Поезд')      # ездят сами
SKIP = ('МАСШТАБ_',)               # машина-линейка, в игре вместо неё настоящая
SIGNS = ['signs_v', 'signs_h', 'ads_l', 'ads_p']

# ---------- Материалы: какой класс рисования и какой цвет ----------
def principled(m):
    return next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m and m.node_tree else None

def linked_image(sock):
    n = sock.links[0].from_node if sock.is_linked else None
    return re.sub(r'\.\w+$', '', n.image.name) if n and n.type == 'TEX_IMAGE' and n.image else None

STRENGTH, IMAGES, warned = {}, {}, set()
def enc(rgb, glow=0.0):
    return [int(round(255 * math.sqrt(min(1, max(0, c))))) for c in rgb] + [int(round(255 * min(1, glow / 16)))]

def classify(m):
    """(класс, rgba) — для текстурных классов в r лежит номер слоя"""
    p = principled(m)
    if not p: return 'solid', enc((.8, .8, .8) if m is None else tuple(m.diffuse_color)[:3])
    I = p.inputs
    base, emit = linked_image(I['Base Color']), linked_image(I['Emission Color'])
    es = I['Emission Strength'].default_value
    for n in (base, emit):
        if n: IMAGES[n] = 1
    if emit:
        k = re.match(r'win(\d)_emit$', emit)
        if k: STRENGTH[f'win{k[1]}'] = es; return 'win', [int(k[1]), 0, 0, 0]
        if emit == 'shops_emit': STRENGTH['shop'] = es; return 'shop', [0, 0, 0, 0]
        if emit in SIGNS: STRENGTH[emit] = es; return 'sign', [SIGNS.index(emit), 0, 0, 0]
    if base == 'asphalt_base': return 'road', [0, 0, 0, 0]
    if base == 'tiles_base': return 'tile', [0, 0, 0, 0]
    if I['Normal'].is_linked and m.name.startswith('Вода'): return 'water', [0, 0, 0, 0]
    col, ec = tuple(I['Base Color'].default_value)[:3], tuple(I['Emission Color'].default_value)[:3]
    if base == 'concrete_base': col = (.10, .10, .106)
    elif (base or emit) and m.name not in warned: warned.add(m.name); print('EXPORT ! текстура материала не поддержана, беру цвет:', m.name)
    a = I['Alpha'].default_value
    if a < 1: return 'holo', enc([c * min(1, es / 2) for c in ec])[:3] + [int(a * 255)]
    if es >= 1: return 'solid', enc(ec, es)
    return 'solid', enc([c + e * es for c, e in zip(col, ec)])

MAT = {}
def mat_of(m):
    k = m.name if m else None
    if k not in MAT: MAT[k] = classify(m)
    return MAT[k]

# ---------- Меши ----------
dg = bpy.context.evaluated_depsgraph_get()
def read(o):
    """углы граней: координаты, uv; треугольники (номера углов); цвет и класс на треугольник"""
    ev = o.evaluated_get(dg); me = ev.to_mesh()
    nv, nl = len(me.vertices), len(me.loops); me.calc_loop_triangles(); nt = len(me.loop_triangles)
    if not nt: ev.to_mesh_clear(); return None
    co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co)
    li = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', li)
    tl = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('loops', tl)
    tm = np.empty(nt, np.int32); me.loop_triangles.foreach_get('material_index', tm)
    uv = np.zeros(nl * 2, np.float32)
    if me.uv_layers.active: me.uv_layers.active.uv.foreach_get('vector', uv)
    slots = [s.material for s in o.material_slots] or [None]
    info = [mat_of(m) for m in slots]
    polys = [tuple(p.vertices) for p in me.polygons]
    pm = [p.material_index for p in me.polygons]
    r = dict(co=co.reshape(-1, 3).copy(), li=li, tri=tl.reshape(-1, 3), tm=np.minimum(tm, len(info) - 1), uv=uv.reshape(-1, 2), info=info, polys=polys, pm=[min(i, len(info) - 1) for i in pm])
    ev.to_mesh_clear(); return r

def world(M, co): return (co @ M[:3, :3].T + M[:3, 3]).astype(np.float32)

objs = [o for o in bpy.context.scene.objects if o.type == 'MESH' and not o.hide_render and o.visible_get() and not o.name.startswith(SKIP)]
use = defaultdict(list)
for o in objs: use[(o.data.name, tuple(s.material.name if s.material else '' for s in o.material_slots)) if not o.modifiers else o.name].append(o)

groups = defaultdict(list); PROPS = []; SEGS = []; DRIVE = []; GLOW = []; ROOFS = []
MEAN = {}

def segments(pts2, zlo, zhi, n):
    SEGS.append((*pts2[0], *pts2[1], zlo, zhi, n[0], n[1]))

def add_static(o, g):
    M = np.array(o.matrix_world); W = world(M, g['co']); C = W[g['li']]
    T = g['tri']; P = C[T]                                  # (t,3,3)
    cen = P.mean(1); N = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); ar = np.linalg.norm(N, axis=1) + 1e-9; N /= ar[:, None]
    far = np.abs(cen[:, :2]).max(1) > FAR
    tx = np.where(far, 100 + (cen[:, 0] > 0), np.floor(cen[:, 0] / TILE)).astype(int); ty = np.where(far, 100 + (cen[:, 1] > 0), np.floor(cen[:, 1] / TILE)).astype(int)
    for s, (cls, rgba) in enumerate(g['info']):
        sel = g['tm'] == s
        if not sel.any(): continue
        for key in set(zip(tx[sel], ty[sel])):
            q = sel & (tx == key[0]) & (ty == key[1]); idx = T[q]; u, inv = np.unique(idx, return_inverse=True)
            groups[cls, key].append((C[u], g['uv'][u], np.tile(np.array(rgba, np.uint8), (len(u), 1)), inv.reshape(-1, 3)))
        if cls in ('road', 'tile'):
            q = sel & (N[:, 2] > .7) & (cen[:, 2] < 12) & (cen[:, 2] > -.5)
            for t in P[q]: DRIVE.append((0 if cls == 'road' else 1, *t.ravel()))
        if o.get('kind') == 'building' and cls != 'holo': ROOFS.extend(P[sel & (np.abs(N[:, 2]) > .5) & (cen[:, 2] > 3) & ~far])
        # светящиеся поверхности у земли добавим в карту света
        e = None
        if cls == 'solid' and rgba[3] > 40: e = np.array([(v / 255) ** 2 for v in rgba[:3]]) * rgba[3] / 255 * 16
        elif cls in ('shop', 'sign'): e = np.array([.30, .24, .26]) if cls == 'shop' else np.array([.5, .3, .42])
        if e is not None:
            q = sel & (cen[:, 2] < 9) & (cen[:, 2] > -.5) & ~far
            for c, a in zip(cen[q], ar[q] / 2): GLOW.append((*c, *(e * a)))
    # стены для столкновений
    for poly, mi in zip(g['polys'], g['pm']):
        if g['info'][mi][0] == 'holo': continue
        p = W[list(poly)]; zlo, zhi = float(p[:, 2].min()), float(p[:, 2].max())
        if zhi - zlo < .05 or zhi < .3 or zlo > 11.4 or (zlo > 1.45 and zhi < 1.5) or np.abs(p[:, :2]).max() > FAR + 10: continue
        n = np.cross(p[1] - p[0], p[2] - p[0]); l = np.linalg.norm(n)
        if l < 1e-9 or abs(n[2] / l) > .7: continue
        ramp = o.get('kind') == 'road'
        if not ramp and not (zlo < 1.4 or (zlo < 11.4 and zhi > 10.3)): continue
        h = np.array([-n[1], n[0]]) / (np.hypot(n[0], n[1]) + 1e-9); t = p[:, :2] @ h; a, b = p[t.argmin(), :2], p[t.argmax(), :2]
        if t.max() - t.min() < .1: continue
        nn = n[:2] / np.hypot(n[0], n[1]); segments((a, b), zlo, zhi, nn)

def clip_box(g, z0=.3, z1=1.4):
    """прямоугольник сечения предмета на высоте бампера"""
    pts = []
    for poly, mi in zip(g['polys'], g['pm']):
        if g['info'][mi][0] == 'holo': continue
        p = g['co'][list(poly)]
        for a, b in zip(p, np.roll(p, -1, 0)):
            for z in (z0, z1):
                if (a[2] - z) * (b[2] - z) < 0: pts.append((a + (b - a) * (z - a[2]) / (b[2] - a[2]))[:2])
            if z0 <= a[2] <= z1: pts.append(a[:2])
    if not pts: return None
    pts = np.array(pts); return pts.min(0), pts.max(0)

BLOB = bytearray()
def put(a):
    while len(BLOB) % 4: BLOB.append(0)
    o = len(BLOB); BLOB.extend(a.tobytes()); return o

for key, L in use.items():
    g = read(L[0])
    if g is None: continue
    name = re.sub(r'[\d.]+$', '', L[0].name); only = all(c == 'solid' for c, _ in g['info']); mov = name.startswith(MOVING)
    if (len(L) >= 6 or mov) and only and L[0].parent is None:
        C = g['co'][g['li']]; col = np.zeros((len(C), 4), np.uint8)
        for s, (_, rgba) in enumerate(g['info']): col[g['tri'][g['tm'] == s].ravel()] = rgba
        Ms = [np.array(o.matrix_world, np.float32) for o in L]
        PROPS.append(dict(name=name, moving=mov, pos=put(C), col=put(col), nv=len(C), idx=put(g['tri'].astype(np.uint32)), ni=int(g['tri'].size), mats=put(np.array([m.T.ravel() for m in Ms], np.float32)), n=len(L), r=float(np.linalg.norm(g['co'], axis=1).max())))
        if mov: continue
        bx = clip_box(g)
        for M in Ms:
            if bx is None: break
            lo, hi = bx; sc = float(np.linalg.norm(M[:3, 2])); q = [(M[:2, :2] @ np.array(c) + M[:2, 3]) for c in ((lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1]))]
            z = float(M[2, 3])
            for a, b in zip(q, q[1:] + q[:1]):
                d = b - a; l = np.hypot(*d)
                if l > .02: segments((a, b), z + .0, z + 1.4 * sc, (d[1] / l, -d[0] / l))
    else:
        for o in L: add_static(o, g)

DRAW = []
for (cls, tile), L in sorted(groups.items(), key=lambda t: (t[0][0], t[0][1])):
    pos = np.concatenate([a[0] for a in L]); uv = np.concatenate([a[1] for a in L]); col = np.concatenate([a[2] for a in L])
    off = np.cumsum([0] + [len(a[0]) for a in L[:-1]]); idx = np.concatenate([a[3] + o for a, o in zip(L, off)]).astype(np.uint32)
    d = dict(cls=cls, far=bool(tile[0] >= 100), pos=put(pos), nv=len(pos), idx=put(idx), ni=int(idx.size), col=put(col))
    if cls not in ('solid', 'holo', 'water'): d['uv'] = put(uv)
    DRAW.append(d)

# ---------- Запечённый свет ----------
lights = [o for o in bpy.context.scene.objects if o.type == 'LIGHT' and o.data.type in ('POINT', 'SPOT') and not o.hide_render and o.visible_get()]
def bake(n, z):
    px = 2 * HALF / n; E = np.zeros((n, n, 3), np.float32); ax = (np.arange(n) + .5) * px - HALF
    def region(x, y, r):
        i0, i1 = max(0, int((x - r + HALF) / px)), min(n, int((x + r + HALF) / px) + 1); j0, j1 = max(0, int((y - r + HALF) / px)), min(n, int((y + r + HALF) / px) + 1); return i0, i1, j0, j1
    for o in lights:
        x, y, lz = o.matrix_world.translation; dz = lz - z
        if dz < .3 or dz > 40: continue
        e = o.data.energy; r = min(70, math.sqrt(e * dz / (4 * math.pi) / .02) if dz < 12 else 70); i0, i1, j0, j1 = region(x, y, r)
        if i1 <= i0 or j1 <= j0: continue
        d2 = (ax[None, i0:i1] - x) ** 2 + (ax[j0:j1, None] - y) ** 2 + dz * dz; ct = dz / np.sqrt(d2); I = e / (4 * math.pi) * ct / d2 / math.pi
        if o.data.type == 'SPOT':
            c = math.cos(o.data.spot_size / 2); I = I * np.clip((ct - c) / max(1e-3, (1 - c) * o.data.spot_blend), 0, 1) ** 1.2
        I *= np.clip(1 - d2 / (r * r + dz * dz), 0, 1) ** 1
        E[j0:j1, i0:i1] += I[..., None] * np.array(o.data.color, np.float32)
    G = np.zeros_like(E)
    g = np.array([q for q in GLOW if q[2] >= z - .1 and q[2] < z + 9], np.float32)
    if len(g):
        i = np.clip(((g[:, 0] + HALF) / px).astype(int), 0, n - 1); j = np.clip(((g[:, 1] + HALF) / px).astype(int), 0, n - 1); np.add.at(G, (j, i), g[:, 3:] / px ** 2)
        f = np.hypot(np.fft.fftfreq(n)[:, None], np.fft.rfftfreq(n)[None])
        K = sum(w * np.exp(-2 * (np.pi * s / px) ** 2 * f ** 2) for w, s in ((.10, 1.3), (.16, 4.5), (.10, 12)))
        for c in range(3): E[..., c] += np.maximum(0, np.fft.irfft2(np.fft.rfft2(G[..., c]) * K, s=(n, n)))
    return E
LM_MAX = 8.0
def save_img(name, a, fmt='JPEG', q=90):
    h, w = a.shape[:2]; b = np.ones((h, w, 4), np.float32); b[..., :a.shape[2]] = a
    im = bpy.data.images.new('_out', w, h, alpha=False); im.colorspace_settings.name = 'Non-Color'; im.pixels.foreach_set(np.clip(b, 0, 1).ravel())
    im.filepath_raw = os.path.join(OUT, name); im.file_format = fmt; im.save(quality=q) if fmt == 'JPEG' else im.save(); bpy.data.images.remove(im)
for nm, n, z in (('light0.png', 2048, 0.0), ('light1.png', 1024, 10.0)): save_img(nm, np.sqrt(np.minimum(bake(n, z), LM_MAX) / LM_MAX), 'PNG')

# ---------- Карта: река, дороги, кварталы, здания, эстакада ----------
# map.png — рисунок для мини-карты и большой карты, mapclass.png — что где находится (для навигатора)
n = 4096; px = 2 * HALF / n; cls_map = np.zeros((n, n), np.uint8)          # 0 — за городом
ROAD, WALK, WATER, HOUSE, HIGH = 1, 2, 3, 4, 5
def raster(tri, v):
    x = (tri[:, 0] + HALF) / px - .5; y = (tri[:, 1] + HALF) / px - .5
    i0, i1, j0, j1 = max(0, int(x.min())), min(n, int(x.max()) + 2), max(0, int(y.min())), min(n, int(y.max()) + 2)
    if i1 <= i0 or j1 <= j0: return
    X, Y = np.meshgrid(np.arange(i0, i1), np.arange(j0, j1)); e = [(x[b] - x[a]) * (Y - y[a]) - (y[b] - y[a]) * (X - x[a]) for a, b in ((0, 1), (1, 2), (2, 0))]
    m = ((e[0] >= 0) & (e[1] >= 0) & (e[2] >= 0)) | ((e[0] <= 0) & (e[1] <= 0) & (e[2] <= 0)); cls_map[j0:j1, i0:i1][m] = v
def tris_of(cls):
    for (c, _), L in groups.items():
        if c == cls:
            for pos, _, _, idx in L: yield from pos[idx]
D = [(d[0], np.array(d[1:]).reshape(3, 3)) for d in DRIVE]
for t in tris_of('water'): raster(t, WATER)
for k, t in D:
    if k == 0 and t[:, 2].max() < 1: raster(t, ROAD)
for k, t in D:
    if k == 1 and t[:, 2].max() < 1: raster(t, WALK)
for k, t in D:
    if k == 0 and .1 < t[:, 2].min() < 1: raster(t, ROAD)                     # площадки поверх тротуара
for t in tris_of('water'):
    if t[:, 2].min() > 0: raster(t, WATER)                                    # бассейны на площади
for t in ROOFS: raster(t, HOUSE)
for k, t in D:
    if t[:, 2].max() >= 1: raster(t, HIGH)
house = cls_map == HOUSE; core = house.copy()
for ax in (0, 1):
    for s in (-3, 3): core &= np.roll(house, s, ax)
pal = np.array([(.040, .030, .070), (.50, .47, .60), (.105, .080, .175), (.09, .38, .86), (.235, .190, .375), (.10, .72, .74)], np.float32)
mp = pal[cls_map]; mp[house & ~core] = (.46, .38, .68)
save_img('map.png', mp.reshape(n // 2, 2, n // 2, 2, 3).mean((1, 3)), 'PNG')
save_img('mapclass.png', np.repeat(cls_map[2::5, 2::5][:819, :819, None] / 5, 3, 2), 'PNG')

# ---------- Текстуры из самого .blend ----------
def tex(name, size=None, fmt='jpg'):
    im = bpy.data.images.get(name + '.png') or bpy.data.images.get(name)
    if not im: print('EXPORT ! нет текстуры', name); return
    c = im.copy(); s = size or im.size[0]
    if s != c.size[0]: c.scale(s, max(1, round(im.size[1] * s / im.size[0])))
    a = np.empty(c.size[0] * c.size[1] * 4, np.float32); c.pixels.foreach_get(a); save_img(f'{name}.{fmt}', a.reshape(c.size[1], c.size[0], 4)[..., :3], 'JPEG', 90); bpy.data.images.remove(c)
for i in range(6): tex(f'win{i}_emit'); tex(f'win{i}_base', 512)
for t in ('shops_emit', 'shops_base', 'asphalt_base', 'asphalt_orm', *SIGNS): tex(t)
for t in ('tiles_base', 'tiles_orm', 'water_nrm'): tex(t)

start = bpy.data.objects.get('СТАРТ'); sm = start.matrix_world if start else None
seg, drv = np.array(SEGS, np.float32), np.array(DRIVE, np.float32)
man = dict(draw=DRAW, props=PROPS, segs=dict(o=put(seg), n=len(seg)), drive=dict(o=put(drv), n=len(drv)), half=HALF, lightMax=LM_MAX, strength=STRENGTH,
           start=[*sm.translation[:2], math.atan2(sm.col[1][0], sm.col[1][1])] if sm else [77, -52, 0])
open(os.path.join(OUT, 'city.bin'), 'wb').write(BLOB); json.dump(man, open(os.path.join(OUT, 'city.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print('EXPORT объектов', len(objs), 'ламп', len(lights), 'кусков', len(DRAW), 'предметов', sum(p['n'] for p in PROPS), 'видов', len(PROPS), 'стен', len(seg), 'полотна', len(drv), 'треуг.', sum(d['ni'] for d in DRAW) // 3, 'МБ', round(len(BLOB) / 1e6, 1))
print('EXPORT классы', {c: sum(d['ni'] // 3 for d in DRAW if d['cls'] == c) for c in {d['cls'] for d in DRAW}}, 'сила', STRENGTH, 'старт', man['start'])
