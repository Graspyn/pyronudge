"""The Blender half of bake3d: renders the frames of one stylized 3D flipbook into a folder. It runs in its own process
(python -m fxpipe._bake3d_worker '<json>'), because bpy keeps global state and can take the interpreter down with it.
bake3d.py starts it, kills it at the timeout and packs what it wrote. This is the only module of fxpipe that imports bpy.

Port of lab/blender/fx_bake_stylized.py: noise-displaced spheres (a core plus lumps) pop out with an ease-out, cool from
white-hot to smoke and break apart through a hard noise clip. The material writes the engine encoding directly as
emission (RGB = ramp value, A = coverage), so nothing is tone-mapped. The random numbers are drawn in the lab script's
order, so the same kind, seed and parameters give the lab's frames.

Input JSON: {"out": dir, "frames": n, "res": px, "seed": n, "samples": n, "layout": ..., "view": ..., "p": {params}}.
Writes shade_####.png per frame and prints one JSON line {"frames": n} when done.
"""
from __future__ import annotations

import json
import math
import os
import random
import sys

import bpy  # noqa: F401  (only here: see the module text)
from mathutils import Vector


def _sstep(e0: float, e1: float, x: float) -> float:
    t = min(max((x - e0) / (e1 - e0), 0), 1)
    return t * t * (3 - 2 * t)


def render(job: dict) -> int:
    p = job["p"]
    layout, view = job["layout"], job["view"]
    out = os.path.abspath(job["out"])
    os.makedirs(out, exist_ok=True)
    rng = random.Random(job["seed"])
    frames = int(job["frames"])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene

    # --- material: toon value + noise break-up, written as emission --------------------------------------------
    mat = bpy.data.materials.new("Toon")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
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
        n = node("ShaderNodeValue", label=name, name=name)
        n.outputs[0].default_value = v
        return n.outputs[0]

    T_heat = val("T_heat", 1.0)
    T_diss = val("T_diss", 0.0)
    geo = node("ShaderNodeNewGeometry")
    oinfo = node("ShaderNodeObjectInfo")
    tc = node("ShaderNodeTexCoord")
    ldir = Vector((-0.45, -0.55, 0.7)).normalized()
    dl = node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    dl.inputs[1].default_value = ldir
    L.new(geo.outputs["Normal"], dl.inputs[0])
    lam = dl.outputs["Value"]
    df = node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    df.inputs[1].default_value = (0, 0, 1) if view == "top" else (0, -1, 0)
    L.new(geo.outputs["Normal"], df.inputs[0])
    facing = math_("MAXIMUM", df.outputs["Value"], 0.0)
    # 3 light bands: shadow / mid / lit
    band = math_("ADD", math_("MULTIPLY", math_("GREATER_THAN", lam, 0.35), 0.5),
                 math_("MULTIPLY", math_("GREATER_THAN", lam, -0.2), 0.5))
    soft = float(p.get("soft", 0.0))

    def blend(hard, smooth):
        """hard * (1 - soft) + smooth * soft; without soft the toon graph stays exactly as it was."""
        if soft <= 0:
            return hard
        return math_("ADD", math_("MULTIPLY", hard, 1.0 - soft), math_("MULTIPLY", smooth, soft))

    # soft: a smooth light falloff instead of the three bands (lit smoke for the realistic pack)
    band = blend(band, math_("MULTIPLY", math_("ADD", lam, 0.6), 1 / 1.6, clamp=True))
    # noise in object space, offset per lump
    off = node("ShaderNodeVectorMath", operation="ADD")
    L.new(tc.outputs["Object"], off.inputs[0])
    rnd3 = node("ShaderNodeCombineXYZ")
    L.new(math_("MULTIPLY", oinfo.outputs["Random"], 37.0), rnd3.inputs[0])
    L.new(math_("MULTIPLY", oinfo.outputs["Random"], 11.0), rnd3.inputs[1])
    L.new(rnd3.outputs[0], off.inputs[1])
    nz = node("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 2.2
    nz.inputs["Detail"].default_value = 2.0
    L.new(off.outputs[0], nz.inputs["Vector"])
    nz2 = node("ShaderNodeTexNoise")
    nz2.inputs["Scale"].default_value = 3.4
    nz2.inputs["Detail"].default_value = 1.0
    L.new(off.outputs[0], nz2.inputs["Vector"])
    # heat: hot where facing the camera, fades with T_heat, noisy edge; two hard steps (toon)
    heat = math_("ADD", math_("SUBTRACT", math_("MULTIPLY", T_heat, 1.3), math_("MULTIPLY", math_("SUBTRACT", 1.0, facing), 0.7)),
                 math_("MULTIPLY", math_("SUBTRACT", nz.outputs["Fac"], 0.5), 0.8))
    fire_w = blend(math_("GREATER_THAN", heat, 0.15), math_("MULTIPLY", math_("SUBTRACT", heat, 0.2), 1 / 0.12, clamp=True))
    heat_q = blend(math_("ADD", math_("MULTIPLY", math_("GREATER_THAN", heat, 0.55), 0.5),
                         math_("MULTIPLY", math_("GREATER_THAN", heat, 0.95), 0.5)),
                   math_("MULTIPLY", math_("SUBTRACT", heat, 0.25), 1 / 0.9, clamp=True))
    fire_v = math_("ADD", 0.45, math_("ADD", math_("MULTIPLY", band, 0.17), math_("MULTIPLY", heat_q, 0.38)))
    smoke_v = math_("ADD", 0.06, math_("MULTIPLY", band, 0.2))
    v = math_("ADD", math_("MULTIPLY", fire_w, fire_v), math_("MULTIPLY", math_("SUBTRACT", 1.0, fire_w), smoke_v))
    # break-up: hard alpha clip on noise against T_diss
    alpha = math_("GREATER_THAN", nz2.outputs["Fac"], T_diss)
    # soft: the silhouette thins out where the surface turns away from the camera (the break-up stays a hard clip:
    # a ramp there leaves half-covered pixels whose unpremultiplied value reads as hot specks in the smoke)
    if soft > 0:
        edge = math_("POWER", math_("MULTIPLY", facing, 1 / 0.6, clamp=True), 1.4)
        alpha = blend(alpha, math_("MULTIPLY", alpha, edge))
    emis = node("ShaderNodeEmission")
    emis.inputs["Strength"].default_value = 1.0
    gam = math_("POWER", v, 1.0)
    gam_node = gam.node
    rgb = node("ShaderNodeCombineColor")
    for i in range(3):
        L.new(gam, rgb.inputs[i])
    L.new(rgb.outputs[0], emis.inputs["Color"])
    tr = node("ShaderNodeBsdfTransparent")
    mix = node("ShaderNodeMixShader")
    L.new(alpha, mix.inputs[0])
    L.new(tr.outputs[0], mix.inputs[1])
    L.new(emis.outputs[0], mix.inputs[2])
    o = node("ShaderNodeOutputMaterial")
    L.new(mix.outputs[0], o.inputs["Surface"])

    # --- meshes ---------------------------------------------------------------------------------------------
    tex = bpy.data.textures.new("Lumpy", "CLOUDS")
    tex.noise_scale = 0.45

    def lump(r, seed):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=r, location=(0, 0, 0))
        ob = bpy.context.active_object
        bpy.ops.object.shade_smooth()
        d = ob.modifiers.new("D", "DISPLACE")
        d.texture = tex
        d.strength = r * 0.45 * (1 + 0.7 * soft)  # soft: lumpier, less like spheres
        d.mid_level = 0.5
        d.texture_coords = "LOCAL"
        ob.data.materials.append(mat)
        ob["seed"] = seed
        return ob

    n_lumps = int(p["lumps"])
    lr = (p["lump_min"], p["lump_max"])
    parts = [(lump(p["core"], 0), Vector((0, 0, 0)), 1.0, 0.0)] if p["core"] > 0 else []  # (object, offset, scale, delay)
    for i in range(n_lumps):
        ob = lump(rng.uniform(*lr), i + 1)
        ob.rotation_euler = (rng.random() * 6, rng.random() * 6, rng.random() * 6)
        if layout == "ring":
            th = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / n_lumps
            off, delay = Vector((math.cos(th), math.sin(th), 0)) * p["spread"] * rng.uniform(0.9, 1.1), rng.uniform(0, 0.04)
        elif layout == "column":
            h = i / max(n_lumps - 1, 1)
            off = Vector((rng.uniform(-1, 1) * p["spread"], rng.uniform(-1, 1) * p["spread"] * 0.5, 0.2 + 2.6 * h))
            delay = 0.32 * h
        else:
            th = rng.uniform(0, 2 * math.pi)
            ph = rng.uniform(-0.35, 1.2) if layout == "blob" else rng.uniform(-0.05, 0.3)
            d = Vector((math.cos(th) * math.cos(ph), math.sin(th) * math.cos(ph) * 0.6, math.sin(ph))).normalized()
            if layout == "flat":
                d = Vector((d.x, d.y, d.z * 0.5))
            off, delay = d * p["spread"] * rng.uniform(0.75, 1.15), rng.uniform(0, 0.03)
        parts.append((ob, off, rng.uniform(0.85, 1.1), delay))

    # --- render setup ---------------------------------------------------------------------------------------
    scn.render.engine = "CYCLES"
    scn.cycles.samples = int(job["samples"])
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 0
    scn.cycles.transparent_max_bounces = 64  # many stacked clipped lumps: 8 ends rays as black specks
    scn.render.resolution_x = scn.render.resolution_y = int(job["res"])
    scn.render.film_transparent = True
    scn.render.image_settings.file_format = "PNG"
    scn.render.image_settings.color_mode = "RGBA"
    try:
        scn.view_settings.view_transform = "Raw"
        gamma = 1.0
    except TypeError:
        scn.view_settings.view_transform = "Standard"
        gamma = 2.2  # pre-undo the sRGB encode
    gam_node.inputs[1].default_value = gamma
    world = bpy.data.worlds.new("W")
    scn.world = world
    cam_d = bpy.data.cameras.new("Cam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = 5.0
    cam = bpy.data.objects.new("Cam", cam_d)
    scn.collection.objects.link(cam)
    scn.camera = cam
    if view == "top":
        cam.location = (0, 0, 10)
        cam.rotation_euler = (0, 0, 0)
    else:
        cam.location = (0, -10, 0.6 + (1.0 if layout == "column" else 0))
        cam.rotation_euler = (math.radians(90), 0, 0)
        if layout == "column":
            cam_d.ortho_scale = 6.5

    for i in range(frames):
        t = i / max(frames - 1, 1)
        for ob, d, sc, dl_ in parts:
            tt = max(t - dl_, 0.0)
            g = 1 - (1 - min(tt / p["grow"], 1)) ** 3  # ease-out pop
            s = (0.5 + (p["swell"] - 0.5) * g + 0.12 * tt) * (1.0 if t >= dl_ else 0.0)  # starts big (impact snap), keeps swelling
            ob.location = d * (s if layout != "column" else 1.0) * (1 + p["push"] * tt) + Vector((0, 0, p["rise"] * tt * tt))
            ob.scale = [max(s * sc * (1 - 0.25 * _sstep(0.6, 1.0, t)), 1e-4)] * 3
            ob.hide_render = t < dl_
        N["T_heat"].outputs[0].default_value = (1 - _sstep(p["heat"] * 0.25, p["heat"], t)) if p["heat"] > 0 else 0.0
        # last frames: everything gone
        N["T_diss"].outputs[0].default_value = 0.18 + 0.62 * _sstep(p["breakup"], 1.0, t) ** 0.8 + 0.4 * _sstep(0.85, 1.0, t)
        scn.render.filepath = os.path.join(out, f"shade_{i:04d}.png")
        bpy.ops.render.render(write_still=True)
    return frames


if __name__ == "__main__":
    job = json.loads(sys.argv[1])
    n = render(job)
    # Blender logs to stdout; the parent looks for this line
    print("BAKE3D_DONE " + json.dumps({"frames": n}), flush=True)
