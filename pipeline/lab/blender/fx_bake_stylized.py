"""Stylized (toon) FX flipbooks from noise-shaped meshes. No fluid sim: a hot core plus lumps that expand,
cool from fire to smoke and break apart. The material writes the FX Forge encoding directly
(RGB = ramp value, A = coverage), so fx_flipbook.py --direct only crops and packs it.

  blender -b --factory-startup --python fx_bake_stylized.py -- --kind burst --out DIR [--seed 1] [--frames 64] [--res 512]
  (also runs with the pip `bpy` module: python fx_bake_stylized.py --kind burst --out DIR)

kinds: burst (fireball -> smoke, breaks apart), puff (smoke poof), pop (small quick hit), cloud (warm flash -> billowing
smoke), dust (wide flat slam dust), ring (dust ring from above, ground sprite), column (rising pillar, bottom-up)
Encoding targets the forge ramp: smoke 0.06..0.30, fire 0.45..1.0 (white-hot core).
Only writes into --out.
"""
import argparse, math, os, random, sys
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
ap = argparse.ArgumentParser()
ap.add_argument("--kind", default="burst", choices=["burst", "puff", "pop", "cloud", "dust", "ring", "column"])
ap.add_argument("--out", required=True)
ap.add_argument("--frames", type=int, default=64)
ap.add_argument("--res", type=int, default=512)
ap.add_argument("--samples", type=int, default=16)
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--lumps", type=int, default=0, help="0 = per kind")
ap.add_argument("--gpu", action="store_true")
ap.add_argument("--only", type=str, default="", help="comma list of frame indices to render (tests)")
a = ap.parse_args(argv)
out = os.path.abspath(os.path.expanduser(a.out)); os.makedirs(out, exist_ok=True)
rng = random.Random(a.seed)

bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
K = {  # per kind: lumps, core radius, lump radius range, spread, expand time, heat end, dissolve start, rise, end scale
    "burst": dict(n=9, core=0.62, lr=(0.32, 0.5), spread=0.62, grow=0.2, heat=0.5, diss=0.42, rise=0.7, big=1.25),
    "puff": dict(n=8, core=0.5, lr=(0.3, 0.45), spread=0.55, grow=0.16, heat=0.0, diss=0.3, rise=0.25, big=1.2),
    "pop": dict(n=6, core=0.45, lr=(0.22, 0.34), spread=0.5, grow=0.12, heat=0.32, diss=0.3, rise=0.2, big=1.1),
    # soft cloud: brief warm flash, then billowing smoke (fb_cloud)
    "cloud": dict(n=11, core=0.45, lr=(0.26, 0.42), spread=0.72, grow=0.22, heat=0.22, diss=0.45, rise=0.15, big=1.25),
    # dust kicked up by a slam: wide and flat, low, no fire
    "dust": dict(n=14, core=0.35, lr=(0.26, 0.42), spread=0.9, grow=0.26, heat=0.0, diss=0.35, rise=0.12, big=1.15, layout="flat", push=0.7),
    # ring of dust seen from above, rushing outward (ground sprite)
    "ring": dict(n=14, core=0.0, lr=(0.3, 0.44), spread=0.55, grow=0.1, heat=0.0, diss=0.2, rise=0.0, big=1.0, layout="ring", push=2.2, view="top"),
    # rising column of lumps, built bottom-up (plumes, tornado bodies, smoke pillars)
    "column": dict(n=11, core=0.0, lr=(0.36, 0.54), spread=0.35, grow=0.18, heat=0.45, diss=0.55, rise=0.5, big=1.1, layout="column", push=0.2),
}[a.kind]
K.setdefault("layout", "blob"); K.setdefault("push", 0.35); K.setdefault("view", "side")
if a.lumps:
    K["n"] = a.lumps

# --- material: toon value + noise break-up, written as emission ------------------------------------------
mat = bpy.data.materials.new("Toon"); mat.use_nodes = True; nt = mat.node_tree; nt.nodes.clear()
N, L = nt.nodes, nt.links


def node(t, **kw):
    n = N.new(t)
    for k, v in kw.items():
        setattr(n, k, v)
    return n


def math_(op, x, y=None, clamp=False):
    m = node("ShaderNodeMath", operation=op, use_clamp=clamp)
    for i, v in enumerate([x, y]):
        if v is None:
            continue
        if isinstance(v, (int, float)):
            m.inputs[i].default_value = v
        else:
            L.new(v, m.inputs[i])
    return m.outputs[0]


def val(name, v):
    n = node("ShaderNodeValue", label=name, name=name); n.outputs[0].default_value = v; return n.outputs[0]


T_heat = val("T_heat", 1.0); T_diss = val("T_diss", 0.0)
geo = node("ShaderNodeNewGeometry"); oinfo = node("ShaderNodeObjectInfo"); tc = node("ShaderNodeTexCoord")
ldir = Vector((-0.45, -0.55, 0.7)).normalized()
dl = node("ShaderNodeVectorMath", operation="DOT_PRODUCT"); dl.inputs[1].default_value = ldir
L.new(geo.outputs["Normal"], dl.inputs[0]); lam = dl.outputs["Value"]
df = node("ShaderNodeVectorMath", operation="DOT_PRODUCT"); df.inputs[1].default_value = (0, 0, 1) if K["view"] == "top" else (0, -1, 0)
L.new(geo.outputs["Normal"], df.inputs[0]); facing = math_("MAXIMUM", df.outputs["Value"], 0.0)
# 3 light bands: shadow / mid / lit
band = math_("ADD", math_("MULTIPLY", math_("GREATER_THAN", lam, 0.35), 0.5), math_("MULTIPLY", math_("GREATER_THAN", lam, -0.2), 0.5))
# noise in object space, offset per lump
off = node("ShaderNodeVectorMath", operation="ADD"); L.new(tc.outputs["Object"], off.inputs[0])
rnd3 = node("ShaderNodeCombineXYZ"); L.new(math_("MULTIPLY", oinfo.outputs["Random"], 37.0), rnd3.inputs[0])
L.new(math_("MULTIPLY", oinfo.outputs["Random"], 11.0), rnd3.inputs[1]); L.new(rnd3.outputs[0], off.inputs[1])
nz = node("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 2.2; nz.inputs["Detail"].default_value = 2.0
L.new(off.outputs[0], nz.inputs["Vector"])
nz2 = node("ShaderNodeTexNoise"); nz2.inputs["Scale"].default_value = 3.4; nz2.inputs["Detail"].default_value = 1.0
L.new(off.outputs[0], nz2.inputs["Vector"])
# heat: hot where facing the camera, fades with T_heat, noisy edge; two hard steps (toon)
heat = math_("ADD", math_("SUBTRACT", math_("MULTIPLY", T_heat, 1.3), math_("MULTIPLY", math_("SUBTRACT", 1.0, facing), 0.7)),
             math_("MULTIPLY", math_("SUBTRACT", nz.outputs["Fac"], 0.5), 0.8))
fire_w = math_("GREATER_THAN", heat, 0.15)
heat_q = math_("ADD", math_("MULTIPLY", math_("GREATER_THAN", heat, 0.55), 0.5), math_("MULTIPLY", math_("GREATER_THAN", heat, 0.95), 0.5))
fire_v = math_("ADD", 0.45, math_("ADD", math_("MULTIPLY", band, 0.17), math_("MULTIPLY", heat_q, 0.38)))
smoke_v = math_("ADD", 0.06, math_("MULTIPLY", band, 0.2))
v = math_("ADD", math_("MULTIPLY", fire_w, fire_v), math_("MULTIPLY", math_("SUBTRACT", 1.0, fire_w), smoke_v))
# break-up: hard alpha clip on noise against T_diss
alpha = math_("GREATER_THAN", nz2.outputs["Fac"], T_diss)
emis = node("ShaderNodeEmission"); emis.inputs["Strength"].default_value = 1.0
GAMMA = 1.0  # set below once the view transform is known
gam = math_("POWER", v, GAMMA); gam_node = gam.node
rgb = node("ShaderNodeCombineColor"); [L.new(gam, rgb.inputs[i]) for i in range(3)]; L.new(rgb.outputs[0], emis.inputs["Color"])
tr = node("ShaderNodeBsdfTransparent"); mix = node("ShaderNodeMixShader")
L.new(alpha, mix.inputs[0]); L.new(tr.outputs[0], mix.inputs[1]); L.new(emis.outputs[0], mix.inputs[2])
o = node("ShaderNodeOutputMaterial"); L.new(mix.outputs[0], o.inputs["Surface"])

# --- meshes ---------------------------------------------------------------------------------------------
tex = bpy.data.textures.new("Lumpy", "CLOUDS"); tex.noise_scale = 0.45


def lump(r, seed):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=r, location=(0, 0, 0))
    ob = bpy.context.active_object; bpy.ops.object.shade_smooth()
    d = ob.modifiers.new("D", "DISPLACE"); d.texture = tex; d.strength = r * 0.45; d.mid_level = 0.5
    d.texture_coords = "LOCAL"
    ob.data.materials.append(mat); ob["seed"] = seed
    return ob


parts = [(lump(K["core"], 0), Vector((0, 0, 0)), 1.0, 0.0)] if K["core"] > 0 else []  # (object, offset, scale, delay)
for i in range(K["n"]):
    ob = lump(rng.uniform(*K["lr"]), i + 1); ob.rotation_euler = (rng.random() * 6, rng.random() * 6, rng.random() * 6)
    if K["layout"] == "ring":
        th = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / K["n"]
        off, delay = Vector((math.cos(th), math.sin(th), 0)) * K["spread"] * rng.uniform(0.9, 1.1), rng.uniform(0, 0.04)
    elif K["layout"] == "column":
        h = i / max(K["n"] - 1, 1)
        off = Vector((rng.uniform(-1, 1) * K["spread"], rng.uniform(-1, 1) * K["spread"] * 0.5, 0.2 + 2.6 * h)); delay = 0.32 * h
    else:
        th = rng.uniform(0, 2 * math.pi); ph = rng.uniform(-0.35, 1.2) if K["layout"] == "blob" else rng.uniform(-0.05, 0.3)
        d = Vector((math.cos(th) * math.cos(ph), math.sin(th) * math.cos(ph) * 0.6, math.sin(ph))).normalized()
        if K["layout"] == "flat":
            d = Vector((d.x, d.y, d.z * 0.5))
        off, delay = d * K["spread"] * rng.uniform(0.75, 1.15), rng.uniform(0, 0.03)
    parts.append((ob, off, rng.uniform(0.85, 1.1), delay))

# --- render setup ---------------------------------------------------------------------------------------
scn.render.engine = "CYCLES"; scn.cycles.samples = a.samples; scn.cycles.use_denoising = False
scn.cycles.max_bounces = 0; scn.cycles.transparent_max_bounces = 64  # many stacked clipped lumps: 8 ends rays as black
if a.gpu:
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for t in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
            try:
                prefs.compute_device_type = t; prefs.get_devices()
                if any(d.type == t for d in prefs.devices):
                    for d in prefs.devices: d.use = True
                    scn.cycles.device = "GPU"; break
            except Exception:
                continue
    except Exception:
        pass
scn.render.resolution_x = scn.render.resolution_y = a.res; scn.render.film_transparent = True
scn.render.image_settings.file_format = "PNG"; scn.render.image_settings.color_mode = "RGBA"
try:
    scn.view_settings.view_transform = "Raw"; GAMMA = 1.0
except TypeError:
    scn.view_settings.view_transform = "Standard"; GAMMA = 2.2  # pre-undo the sRGB encode
gam_node.inputs[1].default_value = GAMMA
world = bpy.data.worlds.new("W"); scn.world = world
cam_d = bpy.data.cameras.new("Cam"); cam_d.type = "ORTHO"; cam_d.ortho_scale = 5.0
cam = bpy.data.objects.new("Cam", cam_d); scn.collection.objects.link(cam); scn.camera = cam
if K["view"] == "top":
    cam.location = (0, 0, 10); cam.rotation_euler = (0, 0, 0)
else:
    cam.location = (0, -10, 0.6 + (1.0 if K["layout"] == "column" else 0)); cam.rotation_euler = (math.radians(90), 0, 0)
    if K["layout"] == "column": cam_d.ortho_scale = 6.5


def sstep(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0), 1); return t * t * (3 - 2 * t)


only = {int(x) for x in a.only.split(",") if x != ""}
for i in range(a.frames):
    if only and i not in only:
        continue
    t = i / max(a.frames - 1, 1)
    for ob, d, sc, dl in parts:
        tt = max(t - dl, 0.0)
        g = 1 - (1 - min(tt / K["grow"], 1)) ** 3                # ease-out pop
        s = (0.5 + (K["big"] - 0.5) * g + 0.12 * tt) * (1.0 if t >= dl else 0.0)  # starts big (impact snap), keeps swelling
        ob.location = d * (s if K["layout"] != "column" else 1.0) * (1 + K["push"] * tt) + Vector((0, 0, K["rise"] * tt * tt))
        ob.scale = [max(s * sc * (1 - 0.25 * sstep(0.6, 1.0, t)), 1e-4)] * 3
        ob.hide_render = t < dl
    N["T_heat"].outputs[0].default_value = (1 - sstep(K["heat"] * 0.25, K["heat"], t)) if K["heat"] > 0 else 0.0
    N["T_diss"].outputs[0].default_value = 0.18 + 0.62 * sstep(K["diss"], 1.0, t) ** 0.8 + 0.4 * sstep(0.85, 1.0, t)  # last frames: everything gone
    scn.render.filepath = os.path.join(out, f"shade_{i:04d}.png")
    bpy.ops.render.render(write_still=True)
print("FXBAKE stylized", a.kind, "view", scn.view_settings.view_transform, "gamma", GAMMA)
print("FXBAKE DONE", out)
