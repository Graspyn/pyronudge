extends "res://fx/layers/fx_bright.gd"
## Trail: a ribbon behind a moving point, over the last `window` seconds (format 0.2, realistic pack; usable by every
## pack). The point is, in this order:
## - the layer's `anchor` (default weapon_tip) when the stage has characters. With `span_to` (e.g. weapon_grip) the
##   ribbon spans the part of the line anchor -> span_to given by `span` (1 = the whole blade) instead of a width;
## - else the `path` points (effect space, travelled at even speed over `path_time` s, 0 = the layer's life);
## - else an arc around `center` (`radius`, `turns` over the life, plane tilted by `tilt` degrees): a swirl.
## Width over length (`width` at the head to `width_tail`), a texture scrolled along it (`scroll` repeats per second),
## erosion that grows from the head to `erosion` at the tail, and a second, wider soft pass (`soft_width` x the width,
## `soft_opacity`). `copies` > 1 draws more ribbons beside it, `copy_spread` m apart and `copy_lag` s later each
## (a dense swirl); `copy_jitter` (0 to 1) varies each copy's lag, height, radius (arc) and width so many copies read
## as a band of fine strands instead of parallel lines. `tail_alpha` keeps the tail visible (1 = a solid band: with a
## `window` of one turn the band draws the whole turn, sweeping open along the motion from its start). Positions are read like every layer's: in the anchor's frame when it has one (fx_instance.gd).
## `fill: sheet` (work package 33, a sheet of light): with `span_to`, the area the blade swept between `anchor` and
## `span_to` over the window is one ribbon surface, brightest along the tip's path and falling off towards the grip
## (`sheet_falloff` power, never below `sheet_floor`); the `copies` then draw as thin ribbons on top of the sheet,
## `copy_spread` m apart from the tip towards the grip. Without characters the layer draws as a ribbon.

const Curves := preload("res://fx/fx_curves.gd")

@export var window := 0.3
@export var samples := 40
@export var width := 0.25
@export var width_tail := 0.0
@export var texture := "trail_hd"
@export var scroll := 1.0
@export var tex_repeat := 1.0
@export var erosion := 0.5
@export var fade_in := 0.05
@export var fade_out := 0.35
@export var soft_width := 3.0
@export var soft_opacity := 0.35
## the ribbon faces the camera (`camera`) or lies in the plane of the motion (`plane`, a disc for a swirl)
@export_enum("camera", "plane") var facing: String = "camera"
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var span_to: String = "none"
@export_range(0.0, 1.0) var span := 0.7
@export var path: Array = []
@export var path_time := 0.0
@export var center := Vector3(0, 1.0, 0)
@export var radius := 1.4
@export var turns := 1.0
@export var tilt := Vector3.ZERO
@export var copies := 1
@export var copy_spread := 0.12
@export var copy_lag := 0.02
@export_range(0.0, 1.0) var copy_jitter := 0.0
@export_range(0.0, 1.0) var tail_alpha := 0.0  ## alpha at the tail end (0 = fades out along the trail, 1 = solid band)
@export_enum("ribbon", "sheet") var fill: String = "ribbon"
@export var sheet_falloff := 1.6
@export var sheet_floor := 0.15
## the material stack on the ribbon's core (docs/mesh-materials.md); empty = the ribbon shader as before. With a
## stack, `texture`, `tex_repeat` and `scroll` are its defaults for base.tex, base.scale.x and base.scroll.x; the
## per-point erosion still eats the strip, and the soft pass and sheet lines keep the ribbon shader.
@export var material := {}
## a curve (fx_curves.gd, docs/any-shape-any-motion.md): when set, the ribbon lies along the curve's visible part (tail at
## its root end, head at its tip end; grow, travel and retract mods move it) instead of trailing a moving point. Its
## `count` copies draw as more ribbons.
@export var curve := {}

const MatStack := preload("res://fx/fx_material.gd")


func _init() -> void:
	super()
	anchor = "weapon_tip"
	life = 0.6


func build(inst) -> Node3D:
	var root := Node3D.new()
	root.set_meta("soft", mesh_child(root, "Soft", ribbon_material(inst, "", 2.0)))
	root.set_meta("core", mesh_child(root, "Core", ribbon_material(inst, texture, 0.0)))
	var mc: ShaderMaterial = (root.get_meta("core") as MeshInstance3D).material_override
	mc.set_shader_parameter("scroll", scroll)
	mc.set_shader_parameter("tex_repeat", tex_repeat)
	if not material.is_empty():
		var over := {"base": {"tex": texture, "scale": [tex_repeat, 1.0], "scroll": [-scroll, 0.0], "r_alpha": 0.0},
			"erode": {"scale": [3.0, 1.0], "scroll": [-scroll * 0.5, 0.0]}}
		mc = MatStack.make(inst, self, MatStack.resolve(material, over))
		mc.set_shader_parameter("vertex_erosion", 1.0)
		mc.set_shader_parameter("erosion_soft", 0.2)
		(root.get_meta("core") as MeshInstance3D).material_override = mc
	var ms: ShaderMaterial = (root.get_meta("soft") as MeshInstance3D).material_override
	ms.set_shader_parameter("opacity", opacity * soft_opacity)
	if fill == "sheet":
		mc.set_shader_parameter("sheet", sheet_falloff)
		mc.set_shader_parameter("sheet_floor", sheet_floor)
		ms.set_shader_parameter("sheet", sheet_falloff * 0.5)
		ms.set_shader_parameter("sheet_floor", 0.0)
		var lines := mesh_child(root, "Lines", ribbon_material(inst, texture, 2.0))
		(lines.material_override as ShaderMaterial).set_shader_parameter("scroll", scroll)
		root.set_meta("lines", lines)
	return root


## The moving point and the span end at local time `lt` (point_at() with `which` 0 and 1), sampling the characters once.
func points_at(inst, lt: float) -> Array:
	if not (inst.has_anchors() and str(anchor) != "none"):
		var p := point_at(inst, lt)
		return [p, p]
	var both: Array = inst.anchor_points(str(anchor), str(span_to), start + lt)
	var a: Vector3 = both[0]
	return [a, a if str(span_to) == "none" else a.lerp(both[1], span)]


## The moving point at local time `lt`, in effect space (metres, before scale). `which` 1 = the span end.
func point_at(inst, lt: float, which := 0) -> Vector3:
	if inst.has_anchors() and str(anchor) != "none":
		var a: Vector3 = inst.anchor_point(str(anchor), start + lt)
		if which == 0 or str(span_to) == "none":
			return a
		return a.lerp(inst.anchor_point(str(span_to), start + lt), span)
	return _free_point(lt, _path_points(), Basis.from_euler(tilt * PI / 180.0))


## The `path` as points ([] when it has fewer than two): read once per frame by update(), not once per sample.
func _path_points() -> PackedVector3Array:
	var pts := PackedVector3Array()
	if path.size() >= 2:
		for p in path:
			pts.append(Vector3(float(p[0]), float(p[1]), float(p[2])))
	return pts


## point_at() without characters: along `pts` (_path_points()) when it has points, else on the arc (`arc` = the tilt's
## basis).
func _free_point(lt: float, pts: PackedVector3Array, arc: Basis) -> Vector3:
	if pts.size() >= 2:
		var total := 0.0
		for i in pts.size() - 1:
			total += (pts[i + 1] - pts[i]).length()
		var dur := path_time if path_time > 0.0 else life
		var dist := clampf(lt / maxf(dur, 0.001), 0.0, 1.0) * total
		for i in pts.size() - 1:
			var seg: float = (pts[i + 1] - pts[i]).length()
			if dist <= seg or i == pts.size() - 2:
				return pts[i].lerp(pts[i + 1], clampf(dist / maxf(seg, 0.0001), 0.0, 1.0))
			dist -= seg
	var ang := TAU * turns * lt / maxf(life, 0.001)
	return center + arc * Vector3(cos(ang) * radius, 0.0, -sin(ang) * radius)


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var core: MeshInstance3D = node.get_meta("core")
	var soft: MeshInstance3D = node.get_meta("soft")
	var k := t / life
	var a := fade(k, fade_in / maxf(life, 0.001), fade_out)
	var to_local := node.transform.affine_inverse()
	var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
	var plane_n := Vector3.ZERO
	if facing == "plane" and not (inst.has_anchors() and str(anchor) != "none") and path.size() < 2:
		plane_n = Basis.from_euler(tilt * PI / 180.0) * Vector3.UP
	var st := Tris.new()
	var ss := Tris.new()
	var drew := false
	var sheet: bool = fill == "sheet" and str(span_to) != "none" and inst.has_anchors() and str(anchor) != "none"
	var sl := Tris.new()
	var drew_lines := false
	if sheet:
		var lt0: float = t
		if lt0 > 0.0:
			_sheet(inst, st, ss, sl, lt0, a, sc, to_local, eye)
			drew = true
			drew_lines = copies > 1
	if not curve.is_empty() and not sheet:
		drew = _curve_ribbons(inst, node, st, ss, t, a, sc, eye) or drew
	# the same for every copy and sample of this frame
	var anchored: bool = inst.has_anchors() and str(anchor) != "none"
	var ppts := _path_points()
	var arc_b := Basis.from_euler(tilt * PI / 180.0)
	var radial_spread: bool = path.size() < 2 and not inst.has_anchors()
	for c in (0 if sheet or not curve.is_empty() else maxi(copies, 1)):
		var lt := t - c * copy_lag
		var jh := Vector3.ZERO  # per copy: lag, height and radius, width (0..1, fixed per copy)
		if copy_jitter > 0.0:
			jh = Vector3(fposmod(sin(c * 12.9898) * 43758.5453, 1.0), fposmod(sin(c * 78.233) * 12543.137, 1.0),
				fposmod(sin(c * 39.425) * 24634.633, 1.0))
			lt -= copy_jitter * 0.06 * jh.x
		if lt <= 0.0:
			continue
		var w0 := maxf(0.0, lt - window)
		var n := maxi(samples, 2)
		var pts := PackedVector3Array()
		var spans := PackedVector3Array()
		var half := PackedFloat32Array()
		var soft_half := PackedFloat32Array()
		var cols := PackedColorArray()
		var soft_cols := PackedColorArray()
		var spread := (c - (copies - 1) * 0.5) * copy_spread + (jh.y - 0.5) * copy_spread * copy_jitter
		var arc: bool = path.size() < 2 and not (inst.has_anchors() and str(anchor) != "none")
		var spanned: bool = str(span_to) != "none" and inst.has_anchors() and str(anchor) != "none"
		for i in n:
			var u := float(i) / (n - 1)  # 0 = tail, 1 = head
			var tt := lerpf(w0, lt, u)
			var both := points_at(inst, tt) if anchored else []
			var p: Vector3 = both[0] if anchored else _free_point(tt, ppts, arc_b)
			if spread != 0.0:
				p += (p - center).normalized() * spread if radial_spread else Vector3(0, spread, 0)
			if copy_jitter > 0.0 and arc:
				var rd := Vector3(p.x - center.x, 0.0, p.z - center.z)
				if rd.length_squared() > 1e-8:
					p += rd.normalized() * (jh.z - 0.5) * copy_jitter * radius * 0.25
			var pl: Vector3 = to_local * (p * sc)
			pts.append(pl)
			var w := lerpf(width_tail, width, u) * sc * 0.5 * (lerpf(0.5, 1.4, jh.x) if copy_jitter > 0.0 else 1.0)
			half.append(w)
			soft_half.append(w * soft_width)
			if spanned:
				var e: Vector3 = to_local * ((both[1] as Vector3) * sc)
				spans.append((e - pl) * 0.5)
			var age := 1.0 - u
			cols.append(Color(lerpf(0.55, 1.0, u), age * erosion, 0, a * lerpf(tail_alpha, 1.0, u)))
			soft_cols.append(Color(lerpf(0.4, 0.85, u), 0, 0, a * lerpf(tail_alpha, 1.0, u)))
		if spans.size() == n:  # the blade sweep: centre the strip between tip and span end
			for i in n:
				pts[i] += spans[i]
		strip(st, pts, half, cols, eye, plane_n, spans)
		var soft_spans := PackedVector3Array()
		for s in spans:
			soft_spans.append(s * soft_width * 0.6)
		strip(ss, pts, soft_half, soft_cols, eye, plane_n, soft_spans)
		drew = true
	inst.restore_pose()
	core.mesh = st.commit() if drew else null
	soft.mesh = ss.commit() if drew else null
	var meshes := [core, soft]
	if node.has_meta("lines"):
		var lines: MeshInstance3D = node.get_meta("lines")
		lines.mesh = sl.commit() if drew_lines else null
		meshes.append(lines)
	for m in meshes:
		(m.material_override as ShaderMaterial).set_shader_parameter("fx_time", t)
	if not material.is_empty():
		var mm := core.material_override as ShaderMaterial
		MatStack.apply(mm, clampf(k, 0.0, 1.0))
		if not (material.get("erode", {}) as Dictionary).has("soft"):
			mm.set_shader_parameter("erosion_soft", 0.2)


## Ribbons along the curve at local time `t` (layer frame): width from `width_tail` at the root end to `width` at the tip.
func _curve_ribbons(inst, node: Node3D, st: Tris, ss: Tris, t: float, a: float, sc: float, eye: Vector3) -> bool:
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = life
	ctx.start = start
	ctx.t = t
	ctx.seed = inst.rng.seed if inst != null else 0
	var n := maxi(samples, 2) - 1
	var drew := false
	for ci in Curves.copies(curve):
		var co := Curves.evaluate(curve, ctx, n, ci)
		if not co.visible:
			continue
		var pts := PackedVector3Array()
		var half := PackedFloat32Array()
		var soft_half := PackedFloat32Array()
		var cols := PackedColorArray()
		var soft_cols := PackedColorArray()
		for i in n + 1:
			var u := float(i) / float(n)
			pts.append(co.pts[i] * sc)
			var w := lerpf(width_tail, width, u) * sc * 0.5
			half.append(w)
			soft_half.append(w * soft_width)
			cols.append(Color(lerpf(0.55, 1.0, u), (1.0 - u) * erosion, 0, a * lerpf(tail_alpha, 1.0, u)))
			soft_cols.append(Color(lerpf(0.4, 0.85, u), 0, 0, a * lerpf(tail_alpha, 1.0, u)))
		strip(st, pts, half, cols, eye, Vector3.ZERO, PackedVector3Array())
		strip(ss, pts, soft_half, soft_cols, eye, Vector3.ZERO, PackedVector3Array())
		drew = true
	return drew


## The sheet of light: one surface between the tip's path and the span end's path over the window, a wider soft pass
## behind it, and `copies - 1` thin ribbons on top, between the tip and the span end.
func _sheet(inst, st: Tris, ss: Tris, sl: Tris, lt: float, a: float, sc: float,
		to_local: Transform3D, eye: Vector3) -> void:
	var w0 := maxf(0.0, lt - window)
	var n := maxi(samples, 2)
	var tips := PackedVector3Array()
	var ends := PackedVector3Array()
	var cols := PackedColorArray()
	var soft_cols := PackedColorArray()
	for i in n:
		var u := float(i) / (n - 1)  # 0 = tail, 1 = head
		var tt := lerpf(w0, lt, u)
		var both := points_at(inst, tt)
		tips.append(to_local * ((both[0] as Vector3) * sc))
		ends.append(to_local * ((both[1] as Vector3) * sc))
		var age := 1.0 - u
		cols.append(Color(lerpf(0.55, 1.0, u), age * erosion, 0, a * lerpf(tail_alpha, 1.0, u)))
		soft_cols.append(Color(lerpf(0.4, 0.85, u), 0, 0, a * lerpf(tail_alpha, 1.0, u)))
	var mid := PackedVector3Array()
	var side := PackedVector3Array()
	var soft_side := PackedVector3Array()
	var none := PackedFloat32Array()
	none.resize(n)
	for i in n:
		var h := (ends[i] - tips[i]) * 0.5
		mid.append(tips[i] + h)
		side.append(h)
		soft_side.append(h * 1.15)
	strip(st, mid, none, cols, eye, Vector3.ZERO, side)
	strip(ss, mid, none, soft_cols, eye, Vector3.ZERO, soft_side)
	for c in range(1, maxi(copies, 1)):
		var lines := PackedVector3Array()
		var half := PackedFloat32Array()
		var lcols := PackedColorArray()
		var lag := c * copy_lag
		for i in n:
			var d := ends[i] - tips[i]
			var f := clampf(c * copy_spread * sc / maxf(d.length(), 0.001), 0.0, 1.0)
			lines.append(tips[i] + d * f)
			half.append(lerpf(width_tail, width, float(i) / (n - 1)) * sc * 0.5)
			var u := clampf(float(i) / (n - 1) - lag / maxf(window, 0.001), 0.0, 1.0)
			lcols.append(Color(lerpf(0.6, 1.0, u), (1.0 - u) * erosion, 0, a * lerpf(tail_alpha, 1.0, u)))
		strip(sl, lines, half, lcols, eye)
