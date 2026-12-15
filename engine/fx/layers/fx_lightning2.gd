extends "res://fx/layers/fx_bright.gd"
## Lightning 2: branching bolts with animated noise (format 0.2, realistic pack; usable by every pack). The existing
## `lightning` layer is unchanged. Modes:
## - path: from `from` to `to`, through `points` when given; with `anchor` / `anchor_to` it runs between two anchors
##   (`to` is read in anchor_to's frame, like lightning's);
## - ring: `count` bolts crawl around a ring of `radius` around `from` (on the ground when from.y is 0), each spanning
##   `arc_deg`, the ring turning at `crawl` degrees per second;
## - floor: `count` arms crawl out over the ground from `from`, reaching `radius` after `grow` seconds.
## Every `flicker` seconds the shape is drawn anew from the instance seed (captures repeat). `branches` side bolts per
## bolt, `jag` = displacement as a share of the length, thickness from `thickness` to `thickness * taper` along each
## bolt, and a wide soft halo (`halo` x the width, `halo_opacity`).
## Hero bolts (work package 80b, all off by default): `hot` draws a white-hot line down the middle of the core (a share
## of the core's width), `glow` a coloured glow pass between the core and the halo (`glow` x the width, at `glow_at`
## on the palette, `glow_opacity`), and `branch_width` / `branch_taper` set how thick the side bolts start and end
## (shares of the main bolt). Together they make a main bolt read thick: white core, coloured body, soft halo.
## Riding a curve (path mode): with `curves` (fx_curves.gd specs, as on a sweep) the bolts follow those curves instead of
## from / to, redrawn every frame so they move with the curve (a whip that lashes, a coil, a rope of electricity), with
## the jags drawn anew every `flicker` seconds; `count` bolts per curve, `branches` side bolts on each.

@export_enum("path", "ring", "floor") var mode: String = "path"
@export var from := Vector3(0, 1.2, 0)
@export var to := Vector3(3, 1.0, 0)
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var anchor_to: String = "none"
@export var points: Array = []
@export var count := 1
@export var branches := 2
@export var jag := 0.22
@export var detail := 5
@export var flicker := 0.06
@export var thickness := 0.05
@export var taper := 0.4
@export var core_at := 0.85  ## palette ramp value of the core (1 = the hottest, white)
@export var halo_at := 0.55  ## palette ramp value of the halo
@export var halo := 4.0
@export var halo_opacity := 0.3
@export var radius := 2.0
@export var arc_deg := 50.0
@export var crawl := 40.0
@export var grow := 0.35
@export var lift := 0.3  ## ring: how far bolts rise off the ground (share of the radius)
@export var fade_in := 0.0
@export var fade_out := 0.4
@export_range(0.0, 1.0) var hot := 0.0
@export var glow := 0.0
@export var glow_at := 0.7
@export var glow_opacity := 0.6
@export var branch_width := 0.55
@export var branch_taper := 0.1
## path mode: curves (fx_curves.gd) the bolts follow; [] = from / to / points
@export var curves: Array = []

const Curves := preload("res://fx/fx_curves.gd")


func _init() -> void:
	super()
	life = 0.6
	intensity = 2.0


func build(inst) -> Node3D:
	var root := Node3D.new()
	var halo_mat := ribbon_material(inst, "", 2.5)
	halo_mat.set_shader_parameter("opacity", opacity * halo_opacity)
	root.set_meta("halo", mesh_child(root, "Halo", halo_mat))
	root.set_meta("core", mesh_child(root, "Core", ribbon_material(inst, "", 3.0)))
	if glow > 0.0:
		var gm := ribbon_material(inst, "", 2.0)
		gm.set_shader_parameter("opacity", opacity * glow_opacity)
		root.set_meta("glow", mesh_child(root, "Glow", gm))
	if hot > 0.0:
		var hm := ribbon_material(inst, "", 2.0)
		hm.set_shader_parameter("ramp_lo", 1.0)
		hm.set_shader_parameter("ramp_hi", 1.0)
		hm.render_priority += 1
		root.set_meta("hot", mesh_child(root, "Hot", hm))
	if not curves.is_empty():
		root.set_meta("curve_seed", inst.rng.seed)
	root.set_meta("seed", inst.rng.randi())
	root.set_meta("gen", -1)
	return root


func _bolt(rng: RandomNumberGenerator, a: Vector3, b: Vector3, levels: int, flat: bool) -> PackedVector3Array:
	var pts := PackedVector3Array([a, b])
	for _l in levels:
		var nxt := PackedVector3Array()
		for i in pts.size() - 1:
			var p0 := pts[i]
			var d := pts[i + 1] - p0
			var off := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1))
			if flat:
				off.y = 0.0
			var dn := d.normalized()
			off -= dn * off.dot(dn)
			nxt.append(p0)
			nxt.append(p0 + d * 0.5 + off * d.length() * jag)
		nxt.append(pts[pts.size() - 1])
		pts = nxt
	return pts


## [points, is_branch] lists for one bolt with its branches.
func _branching(rng: RandomNumberGenerator, a: Vector3, b: Vector3, flat: bool) -> Array:
	var main := _bolt(rng, a, b, detail, flat)
	var out := [[main, false]]
	var len := a.distance_to(b)
	for _i in branches:
		if main.size() < 8:
			break
		var k := rng.randi_range(2, main.size() - 5)
		var dir := (main[k + 2] - main[k]).normalized()
		var side := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.6, 0.6), rng.randf_range(-1, 1))
		if flat:
			side.y = 0.0
		var e := main[k] + (dir + side.normalized() * 0.9).normalized() * len * rng.randf_range(0.15, 0.35)
		if flat:
			e.y = main[k].y
		out.append([_bolt(rng, main[k], e, maxi(detail - 1, 1), flat), true])
	return out


func _ring_bolt(rng: RandomNumberGenerator, c: Vector3, a0: float, a1: float) -> PackedVector3Array:
	# a few points on the circle, lifted in the middle, then jagged by midpoint displacement between them
	var keys := 4
	var pts := PackedVector3Array()
	for i in keys + 1:
		var u := float(i) / keys
		var ang := lerpf(a0, a1, u)
		var h := sin(u * PI) * radius * lift * rng.randf_range(0.3, 1.0)
		var p := c + Vector3(cos(ang) * radius, h, -sin(ang) * radius)
		if i == 0:
			pts.append(p)
		else:
			var seg := _bolt(rng, pts[pts.size() - 1], p, maxi(detail - 2, 1), false)
			for j in range(1, seg.size()):
				pts.append(seg[j])
	return pts


## Bolts along the evaluated curves: each curve's points (12 spans) jagged by midpoint displacement, plus side bolts.
func _along_curves(inst, node: Node3D, t: float, rng: RandomNumberGenerator, sc: float) -> Array:
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = life
	ctx.start = start
	ctx.t = t
	ctx.seed = int(node.get_meta("curve_seed", 0))
	var out := []
	for c in curves:
		if not (c is Dictionary):
			continue
		for ci in Curves.copies(c):
			var co: Curves.Out = Curves.evaluate(c, ctx, 12, ci)
			if not co.visible or co.pts.size() < 2 or co.length < 0.02:
				continue
			for _b in maxi(count, 1):
				var main := PackedVector3Array([co.pts[0] * sc])
				for i in range(1, co.pts.size()):
					var seg := _bolt(rng, main[main.size() - 1], co.pts[i] * sc, maxi(detail - 3, 1), false)
					for j in range(1, seg.size()):
						main.append(seg[j])
				out.append([main, false])
				for _s in branches:
					if main.size() < 6:
						break
					var k := rng.randi_range(1, main.size() - 4)
					var dir := (main[k + 2] - main[k]).normalized()
					var side := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1)).normalized()
					var e := main[k] + (dir * 0.7 + side).normalized() * co.length * sc * rng.randf_range(0.08, 0.2)
					out.append([_bolt(rng, main[k], e, maxi(detail - 2, 1), false), true])
	return out


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var core: MeshInstance3D = node.get_meta("core")
	var halo_mi: MeshInstance3D = node.get_meta("halo")
	var gen := int(t / flicker) if flicker > 0.0 else 0
	var need_reach := mode == "floor" and grow > 0.0 and t < grow + flicker
	var follow := mode == "path" and not curves.is_empty()
	if follow or gen != int(node.get_meta("gen")) or need_reach or node.get_meta("to", Vector3.INF) != to:
		node.set_meta("gen", gen)
		node.set_meta("to", to)  # `to` follows anchor_to: redraw when it moved
		var rng := RandomNumberGenerator.new()
		rng.seed = int(node.get_meta("seed")) + gen * 7919
		var bolts := []
		var flat := mode == "floor"
		match mode:
			"ring":
				var turn := deg_to_rad(crawl) * t
				for i in maxi(count, 1):
					var a0 := TAU * i / maxi(count, 1) + turn + rng.randf_range(-0.2, 0.2)
					var main := _ring_bolt(rng, from * sc, a0, a0 + deg_to_rad(arc_deg))
					bolts.append([main, false])
					for _b in branches:
						var k := rng.randi_range(1, main.size() - 2)
						var e := main[k] + Vector3(rng.randf_range(-1, 1), rng.randf_range(0.0, 1.2), rng.randf_range(-1, 1)) * radius * 0.2
						bolts.append([_bolt(rng, main[k], e, maxi(detail - 2, 1), false), true])
			"floor":
				var reach := radius * (ease_k(t / grow, 2.0) if grow > 0.0 else 1.0)
				for i in maxi(count, 1):
					var ang := TAU * i / maxi(count, 1) + rng.randf_range(-0.3, 0.3)
					var dir := Vector3(cos(ang), 0, -sin(ang))
					var a := Vector3(from.x, 0.0, from.z) * sc + Vector3(0, 0.02, 0) + dir * reach * 0.12 * sc
					bolts.append_array(_branching(rng, a, a + dir * reach * sc, true))
			_ when follow:
				bolts = _along_curves(inst, node, t, rng, sc)
			_:
				var chain := [from * sc]
				for p in points:
					chain.append(Vector3(float(p[0]), float(p[1]), float(p[2])) * sc)
				chain.append(to * sc)
				for _c in maxi(count, 1):
					for i in chain.size() - 1:
						var a: Vector3 = chain[i]
						if i == 0 and _c > 0:
							a += Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.5, 0.5), rng.randf_range(-1, 1)) * 0.15 * sc
						bolts.append_array(_branching(rng, a, chain[i + 1], false))
		var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
		var normal := Vector3.UP if flat else Vector3.ZERO
		var st := Tris.new()
		var sh := Tris.new()
		var sg := Tris.new()
		var sw := Tris.new()
		for b in bolts:
			var pts: PackedVector3Array = b[0]
			var branch: bool = b[1]
			var w := thickness * sc * (branch_width if branch else 1.0) * 0.5
			var hw := PackedFloat32Array()
			var hh := PackedFloat32Array()
			var cols := PackedColorArray()
			var halo_cols := PackedColorArray()
			for i in pts.size():
				var u := float(i) / (pts.size() - 1)
				var x := w * lerpf(1.0, taper if not branch else branch_taper, u) * rng.randf_range(0.75, 1.15)
				hw.append(x)
				hh.append(x * halo)
				var al := 1.0 if not branch else 1.0 - u * u
				cols.append(Color(core_at if not branch else core_at * 0.9, 0, 0, al))
				halo_cols.append(Color(halo_at, 0, 0, al))
			strip(st, pts, hw, cols, eye, normal)
			strip(sh, pts, hh, halo_cols, eye, normal)
			if glow > 0.0:
				var gw := PackedFloat32Array()
				var gcols := PackedColorArray()
				for i in pts.size():
					gw.append(hw[i] * glow)
					gcols.append(Color(glow_at, 0, 0, cols[i].a))
				strip(sg, pts, gw, gcols, eye, normal)
			if hot > 0.0:
				var ww := PackedFloat32Array()
				for i in pts.size():
					ww.append(hw[i] * hot)
				strip(sw, pts, ww, cols, eye, normal)
		core.mesh = st.commit() if not bolts.is_empty() else null
		halo_mi.mesh = sh.commit() if not bolts.is_empty() else null
		if node.has_meta("glow"):
			(node.get_meta("glow") as MeshInstance3D).mesh = sg.commit() if not bolts.is_empty() else null
		if node.has_meta("hot"):
			(node.get_meta("hot") as MeshInstance3D).mesh = sw.commit() if not bolts.is_empty() else null
	var k := t / life
	var a := fade(k, fade_in, fade_out) * (0.8 + 0.2 * sin(t * 90.0))
	var passes := [core, halo_mi]
	for extra in ["glow", "hot"]:
		if node.has_meta(extra):
			passes.append(node.get_meta(extra))
	for m in passes:
		var mat := m.material_override as ShaderMaterial
		mat.set_shader_parameter("alpha_mul", a)
		mat.set_shader_parameter("fx_time", t)
