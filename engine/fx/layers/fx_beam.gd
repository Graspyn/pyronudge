extends "res://fx/layers/fx_layer.gd"
## A beam from `from` to `to` (plan D4): a white-hot core inside a wider coloured glow, both camera-facing strips whose
## texture scrolls along the beam and that wobble with noise, rings of energy that travel from the source to the
## target, a glow at the source and a splash where the beam lands. `from` is read in the layer's frame (the `anchor`),
## `to` follows `anchor_to` like a projectile's (format 0.2). The beam reaches the target over `grow` s, holds, and
## thins out over the last `fade_out` of its life. Everything is a pure function of the layer's time.
## Events (fx_layer.gd): `hit` where and when the beam reaches its target, `death` there at the end of its life.

const Curves := preload("res://fx/fx_curves.gd")

@export var from := Vector3(0, 1.2, 0)
@export var to := Vector3(3, 1.2, 0)
## format 0.2: the anchor the `to` end follows (`from` follows `anchor`); none = `to` stays in the layer's frame
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var anchor_to: String = "none"
@export var grow := 0.08  ## seconds for the beam to reach the target
@export_range(0.0, 1.0) var fade_out := 0.25  ## share of the life over which the beam thins out at the end
@export var width := 0.16  ## core width, metres
@export var glow_width := 0.7  ## glow width, metres (0 = no glow)
@export var core_ramp := Vector2(0.8, 1.0)
@export var glow_ramp := Vector2(0.35, 0.85)
@export var glow_opacity := 0.7
@export var texture := "beam"
@export var glow_texture := "lib_streak_soft"
@export var scroll := 4.0  ## texture repeats per second flowing towards the target
@export var tile := 1.5  ## metres per texture repeat along the beam
@export var wobble := 0.025  ## metres the beam waves sideways (0 at both ends)
@export var wobble_freq := 1.2  ## waves per metre
@export var wobble_speed := 9.0
@export var pulse := 0.12  ## width flicker, share of the width
@export var segments := 32
@export var rings := 4  ## energy rings travelling along the beam (0 = none)
@export var ring_size := 0.5
@export var ring_speed := 7.0  ## metres per second
@export var ring_texture := "lib_ring_rough"
@export var source_size := 0.7  ## glow at the source (0 = none)
@export var splash_size := 1.3  ## glow and flare where the beam lands (0 = none)
@export var source_texture := "glow"
## a curve (fx_curves.gd, docs/any-shape-any-motion.md) the beam runs along instead of the straight line from -> to
## (an arc, a chain that sags, a beam that snakes); its points are in the layer's frame, `reach` still grows it
@export var curve := {}
@export var splash_texture := "lib_flare_wide"


func _init() -> void:
	additive = true
	intensity = 1.6
	life = 0.9


func build(inst) -> Node3D:
	var root := Node3D.new()
	for part in [["Glow", glow_texture, glow_width > 0.0], ["Core", texture, true]]:
		if not part[2]:
			continue
		var mi := MeshInstance3D.new()
		mi.name = part[0]
		mi.top_level = true
		mi.mesh = ArrayMesh.new()
		var m := make_material(inst, inst.lib.tex(part[1]))
		var r: Vector2 = glow_ramp if part[0] == "Glow" else core_ramp
		m.set_shader_parameter("ramp_lo", r.x)
		m.set_shader_parameter("ramp_hi", r.y)
		m.set_shader_parameter("uv_scroll", Vector2(-scroll, 0.0))
		if part[0] == "Glow":
			m.set_shader_parameter("opacity", opacity * glow_opacity)
			m.set_shader_parameter("noise_amount", 0.6)
			m.set_shader_parameter("noise_scale", Vector2(1.0, 0.5))
			m.set_shader_parameter("noise_scroll", Vector2(-scroll * 0.7, 0.0))
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(mi)
	if rings > 0:
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.use_colors = true
		var q := QuadMesh.new()
		q.size = Vector2.ONE
		mm.mesh = q
		mm.instance_count = rings
		var mmi := MultiMeshInstance3D.new()
		mmi.name = "Rings"
		mmi.top_level = true  # posed in world space
		mmi.multimesh = mm
		mmi.material_override = make_material(inst, inst.lib.tex(ring_texture))
		mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(mmi)
	for part in [["Source", source_texture, source_size], ["Splash", source_texture, splash_size],
			["Flare", splash_texture, splash_size]]:
		if float(part[2]) <= 0.0:
			continue
		var mi := MeshInstance3D.new()
		mi.name = part[0]
		var q := QuadMesh.new()
		q.size = Vector2.ONE
		mi.mesh = q
		var m := make_material(inst, inst.lib.tex(part[1]))
		m.set_shader_parameter("billboard", true)
		if part[0] == "Splash":
			m.set_shader_parameter("ramp_lo", 0.45)
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(mi)
	return root


## Where the beam's tip is at local time `t`: 0 at the source, 1 at the target.
func reach(t: float) -> float:
	return ease_k(t / maxf(grow, 0.001), 2.0) if grow > 0.0 else 1.0


## Width multiplier over the life: a quick pop, a flicker, thinning out at the end.
func envelope(t: float) -> float:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var a := fade(k, 0.0, fade_out) * clampf(t / 0.03, 0.0, 1.0)
	return a * (1.0 + pulse * sin(t * 47.0) * sin(t * 13.0 + 1.3))


func events(inst, _node: Node3D, kind: String) -> Array:
	if kind == "floor":
		return []
	var t := grow if kind == "hit" else life
	return [{"t": t, "p": to * inst.scale_mul, "at": t}]


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var xf: Transform3D = node.global_transform
	var a: Vector3 = xf * (from * sc)
	var b: Vector3 = xf * (to * sc)
	var L := a.distance_to(b)
	if L < 0.001:
		return
	var dir := (b - a) / L
	var cam_pos: Vector3 = inst.camera.global_position
	var s1 := dir.cross(Vector3.UP if absf(dir.y) < 0.95 else Vector3.RIGHT).normalized()
	var s2 := dir.cross(s1)
	var r := reach(t)
	var env := envelope(t)
	var n := maxi(segments, 2)
	var pts := PackedVector3Array()
	for i in n + 1:
		var u := float(i) / n * r
		var d := u * L
		var pin := minf(1.0, minf(u, 1.0 - u) * 6.0)  # still at both ends
		var w := wobble * sc * pin
		var off := s1 * sin(d * wobble_freq * TAU - t * wobble_speed) * w \
			+ s2 * cos(d * wobble_freq * 1.37 * TAU + t * wobble_speed * 0.8) * w * 0.6
		pts.append(a + dir * d + off)
	if not curve.is_empty():
		pts = _curve_points(inst, node, t, n, r)
		L = maxf(Curves.polyline_length(pts) / maxf(r, 0.001), 0.001)
		dir = (pts[n] - pts[maxi(n - 1, 0)]).normalized()
	for part in [["Glow", glow_width], ["Core", width]]:
		var mi := node.get_node_or_null(part[0]) as MeshInstance3D
		if mi == null:
			continue
		(mi.material_override as ShaderMaterial).set_shader_parameter("fx_time", t)
		_strip(mi, pts, float(part[1]) * sc * env * 0.5, cam_pos, r * L / maxf(tile * sc, 0.01))
	var rn := node.get_node_or_null("Rings") as MultiMeshInstance3D
	if rn != null:
		var mm := rn.multimesh
		for i in rings:
			var ph := fposmod(t * ring_speed * sc / L + float(i) / rings, 1.0)
			if ph > r or env <= 0.0:
				mm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ONE * 0.0001), Vector3.ZERO))
				continue
			var sz := ring_size * sc * (0.6 + 0.6 * ph) * env
			var spin := t * 3.0 + float(i) * 1.7
			var bx := s1.rotated(dir, spin) * sz
			var by := s2.rotated(dir, spin) * sz
			mm.set_instance_transform(i, Transform3D(Basis(bx, by, dir), pts[int(round(ph / maxf(r, 0.001) * n))]))
			mm.set_instance_color(i, Color(0.9, 1, 1, sin(PI * ph)))
	var tip: Vector3 = pts[n]
	var arrived := r >= 0.999
	_glow(node, "Source", a, source_size * sc * env * (0.9 + 0.2 * sin(t * 31.0)), 1.0)
	_glow(node, "Splash", tip, splash_size * sc * env * (0.85 + 0.3 * sin(t * 23.0 + 0.7)), 1.0 if arrived else 0.0)
	_glow(node, "Flare", tip, splash_size * sc * env * 1.4 * (1.0 + 0.25 * sin(t * 37.0)), 1.0 if arrived else 0.0, 0.35)


## The beam's curve in world space at local time `t`: n + 1 points over the first `r` of its visible part.
func _curve_points(inst, node: Node3D, t: float, n: int, r: float) -> PackedVector3Array:
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = life
	ctx.start = start
	ctx.t = t
	ctx.seed = inst.rng.seed if inst != null else 0
	var co := Curves.evaluate(curve, ctx, n, 0)
	var dummy := PackedFloat32Array()
	var part := Curves.resample(co.pts, n, 0.0, clampf(r, 0.001, 1.0), dummy)
	var xf: Transform3D = node.global_transform
	var sc: float = inst.scale_mul
	for i in part.size():
		part[i] = xf * (part[i] * sc)
	return part


## A camera-facing glow at `at`, `size` wide and `squash` x as tall.
func _glow(node: Node3D, name: String, at: Vector3, size: float, a: float, squash := 1.0) -> void:
	var mi := node.get_node_or_null(name) as MeshInstance3D
	if mi == null:
		return
	mi.visible = a > 0.0 and size > 0.0001
	var s := maxf(size, 0.0001)
	mi.global_transform = Transform3D(Basis.from_scale(Vector3(s, s * squash, s)), at)


## A camera-facing strip through `pts` (world space), `hw` half wide, texture u running `rep` repeats along it, soft at
## both ends.
func _strip(mi: MeshInstance3D, pts: PackedVector3Array, hw: float, cam_pos: Vector3, rep: float) -> void:
	var am := mi.mesh as ArrayMesh
	am.clear_surfaces()
	if hw <= 0.0001:
		return
	var n := pts.size()
	var verts := PackedVector3Array()
	var uvs := PackedVector2Array()
	var cols := PackedColorArray()
	var idx := PackedInt32Array()
	for i in n:
		var u := float(i) / float(n - 1)
		var tan_v := pts[mini(i + 1, n - 1)] - pts[maxi(i - 1, 0)]
		var side := tan_v.cross(cam_pos - pts[i]).normalized() * hw
		verts.append(pts[i] + side)
		verts.append(pts[i] - side)
		uvs.append(Vector2(u * rep, 0.0))
		uvs.append(Vector2(u * rep, 1.0))
		var c := Color(1, 1, 1, smoothstep(0.0, 0.04, u) * smoothstep(1.0, 0.94, u))
		cols.append(c)
		cols.append(c)
	for i in n - 1:
		var v := i * 2
		idx.append_array([v, v + 1, v + 2, v + 1, v + 3, v + 2])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_TEX_UV] = uvs
	arr[Mesh.ARRAY_COLOR] = cols
	arr[Mesh.ARRAY_INDEX] = idx
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
