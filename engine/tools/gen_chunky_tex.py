"""v19 chunky texture set (audit 2026-11-11): shapes that still read at phone size.
Encoding as everywhere in the forge: RGB = ramp value (0 dark outline .. 1 white-hot), A = alpha.
usage: gen_chunky_tex.py <tex_dir>"""
import sys, numpy as np
from PIL import Image, ImageFilter
out = sys.argv[1]; N = 256; SS = 3
M = N * SS
y, x = np.mgrid[0:M, 0:M].astype(np.float32)
u = (x + 0.5) / M - 0.5; v = (y + 0.5) / M - 0.5
r = np.hypot(u, v); ang = np.arctan2(v, u)

def aa(d, w=1.5 / M):  # signed distance (inside < 0) -> coverage
    return np.clip(0.5 - d / w, 0, 1)

def save(name, val, alpha):
    im = np.dstack([np.clip(val, 0, 1)] * 3 + [np.clip(alpha, 0, 1)])
    Image.fromarray((im * 255).astype(np.uint8), 'RGBA').resize((N, N), Image.LANCZOS).save(f'{out}/{name}.png')

def ring(name, rc, hw, wob=0.0, seed=0):
    rng = np.random.default_rng(seed)
    rr = r.copy()
    if wob > 0:
        for k in range(2, 7):
            rr = rr + wob * rng.uniform(0.3, 1) / k * np.sin(k * ang + rng.uniform(0, 6.28))
    d = np.abs(rr - rc) - hw
    a = aa(d)
    t = np.clip((rr - (rc - hw)) / (2 * hw), 0, 1)       # 0 inner edge .. 1 outer edge
    val = np.where(t < 0.3, 1.0, np.where(t < 0.72, 0.62, 0.12))  # white-hot inside, colour, dark rim outside
    save(name, val, a)

ring('ring_ck', 0.40, 0.042)
ring('ring_ck_thin', 0.43, 0.026)
ring('ring_ck_rough', 0.40, 0.04, 0.012, 3)

# shockwave: hard bright outer edge, body falls off towards the centre, dark outline
t = np.clip((r - 0.22) / (0.45 - 0.22), 0, 1)
a = aa(r - 0.45) * np.clip(t, 0, 1) ** 1.6
val = np.where(r > 0.425, 0.15, np.where(r > 0.385, 1.0, 0.45 + 0.3 * t))
save('shock_ck', val, a)

# ground fill disc: flat saturated fill with a crisp brighter rim line (heal / aura / telegraph areas)
a = aa(r - 0.46) * np.where(r > 0.415, 1.0, 0.5)
val = np.where(r > 0.445, 0.2, np.where(r > 0.415, 0.95, 0.55 + 0.15 * (r / 0.415) ** 2))
save('disc_ck', val, a)

def blobs(seed, n):
    rng = np.random.default_rng(seed)
    cs = [(0.0, 0.03, 0.27)]
    a0 = rng.uniform(0, 6.28)
    for i in range(n):
        an = a0 + i * 6.28 / n + rng.uniform(-0.3, 0.3); d = rng.uniform(0.17, 0.24)
        cs.append((np.cos(an) * d, np.sin(an) * d * 0.8, rng.uniform(0.13, 0.19)))
    return cs

# chunky toon smoke puff: cauliflower silhouette, lit from the upper left, shaded underside, dark rim
for i in range(4):
    cs = blobs(10 + i, 4 + i % 2)
    d = np.full_like(r, 9.0); hgt = np.zeros_like(r)
    for (cx, cy, cr) in cs:
        q = np.hypot(u - cx, v - cy)
        d = np.minimum(d, q - cr)
        hgt = np.maximum(hgt, np.sqrt(np.clip(cr * cr - q * q, 0, None)))   # union of half spheres
    a = aa(d)
    gy, gx = np.gradient(hgt, 1.0 / M)
    nz = 1.0 / np.sqrt(gx * gx + gy * gy + 1.0)
    lit = (gx * 0.5 + gy * 0.75) * nz + 0.45 * nz     # light from the upper left
    l8 = Image.fromarray((np.clip(lit * 0.5 + 0.5, 0, 1) * 255).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(M / 90))
    lit = np.asarray(l8).astype(np.float32) / 255 * 2 - 1
    val = np.where(lit > 0.38, 1.0, np.where(lit > 0.0, 0.62, 0.28))   # 3 cel bands
    val = np.where(d > -0.016, 0.0, val)                              # dark rim
    save(f'puffc{i}', val, a)

# chunky streak spark: fat tapered wedge, white head, coloured tail
t = (u + 0.5)                       # 0 tail .. 1 head
hw = 0.05 + 0.19 * np.clip(t, 0, 1) ** 0.8
d = np.abs(v) - hw
d = np.maximum(d, np.hypot(u - 0.36, v) - 0.125) if False else d
a = aa(d) * aa(-(u + 0.46)) * aa(np.hypot(np.maximum(u - 0.24, 0), v) - 0.236)
val = np.where(t > 0.62, 1.0, np.where(t > 0.3, 0.72, 0.5))
save('spark_ck', val, a)

# chunky 4-point twinkle: fat diamond arms, white core
def star(name, pts, inner, outer, rot=0.0, core=0.5):
    k = pts
    aa_ = (ang + rot) % (2 * np.pi / k) - np.pi / k
    # polar star distance
    rr_edge = inner * outer / (np.abs(np.sin(aa_)) * (outer - inner * np.cos(np.pi / k)) / np.sin(np.pi / k) + inner * np.abs(np.cos(aa_))) if False else None
    # simpler: lerp radius between outer (at tips) and inner (between tips) with a sharp profile
    w = np.abs(aa_) / (np.pi / k)             # 1 at tip, 0 between
    edge = inner + (outer - inner) * w ** 2.2
    d = r - edge
    a = aa(d)
    val = np.where(d > -0.016, 0.1, np.where(r < inner * core * 2, 1.0, 0.8))
    save(name, val, a)
# v20 twinkle: a concave four-point star (long vertical arm, shorter cross arm) with a small diagonal star behind it,
# a white core and a deep-colour rim. Replaces the four-petal glint_ck, which looked like a plain cross.
def astroid(uu, vv, ru, rv, p=0.55):
    return (np.abs(uu) / ru) ** p + (np.abs(vv) / rv) ** p - 1.0   # < 0 inside
c45 = np.sqrt(0.5)
ud, vd = (u + v) * c45, (v - u) * c45
big = astroid(u, v, 0.36, 0.48)
dia = astroid(ud, vd, 0.27, 0.27, 0.7)
body = np.minimum(big, dia)
a = np.clip(0.5 - body / 0.03, 0, 1)
rim = np.minimum(astroid(u, v, 0.31, 0.43), astroid(ud, vd, 0.21, 0.21, 0.7))
core = astroid(u, v, 0.15, 0.2, 0.7)
val = np.where(core < 0, 1.0, np.where(rim < 0, 0.82, 0.3))
save('glint_ck', val, a)
star('star_ck', 5, 0.2, 0.46, rot=np.pi / 2)
star('burst_ck', 8, 0.2, 0.47)

# fat ray fan: 7 hard wedges of uneven length (replaces hairline rays)
rng = np.random.default_rng(5)
a = np.zeros_like(r); val = np.zeros_like(r)
for i in range(7):
    a0 = i * 2 * np.pi / 7 + rng.uniform(-0.2, 0.2); ln = rng.uniform(0.33, 0.48); wd = rng.uniform(0.09, 0.15)
    da = np.abs((ang - a0 + np.pi) % (2 * np.pi) - np.pi)
    half = wd * (1 - r / ln)
    c = aa(da * r - half * 0.5) * aa(r - ln)
    a = np.maximum(a, c)
val = np.where(r < 0.2, 1.0, 0.72)
save('rays_ck', val, a * np.clip(1.15 - r / 0.5, 0, 1))

# coin with a dark outline, rim, face and a highlight bar: reads as a coin at 15 px
d = r - 0.46
a = aa(d)
val = np.where(r > 0.43, 0.42, np.where(r > 0.33, 0.95, 0.8))
bar = np.abs((u + v) * 0.7071 + 0.05) < 0.045
val = np.where(bar & (r < 0.29), 1.0, val)
val = np.where((np.abs(u) < 0.045) & (np.abs(v) < 0.17) & ~bar, 0.6, val)
save('coin_ck', val, a)
print('ok')
