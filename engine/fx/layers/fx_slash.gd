extends "res://fx/layers/fx_layer.gd"
## Crescent slash (spec 92a, docs/anime-look.md): a thin, clean arc of light swept along a blade's path, the shape of a
## polished cel-shaded action game. One layer is one finished slash: a head races along the arc (`sweep_in` of the life,
## fast ease-out), holds (`hold`), then the arc erodes from its tail towards the head while the head runs on a little.
## Across the band it is cel-shaded in `steps` hard tone steps: a white-hot core near the outer (cutting) edge that
## grades into the saturated element colour towards the inner edge (palette between `ramp_lo` and `ramp_hi`), a thin
## bright `rim` on the cutting edge, the inner side breaking into `streaks`. Towards the tail the band thins to its cutting
## edge and fades a little (`tail_alpha`: higher = a longer thin tail). The core is `glow` times brighter (it blooms in
## the anime pack).
##
## Shape: an arc of `radius` m (to `radius_to` over the life) and `arc_deg` degrees in the XZ plane, centred on +X, band
## `width` (share of the radius) thickest towards the head (`skew` > 1) and pointed at both ends; `curl` lifts the head
## above the tail (m, a helix, so the arc reads from the side); `cross` adds a second band turned 90 degrees about the
## arc (alpha share), so a slash seen edge-on still shows a blade of light. Turned by `yaw_deg`, `tilt_deg`, `roll_deg`
## (applied yaw, tilt, roll, as the shape layer), placed at `offset`, `mirror` sweeps the other way round.
## `count` slashes in a flurry: each `count_yaw` degrees further round, `count_roll` degrees rolled, `count_delay` s later
## and `count_scale` times the size of the one before.

const SHADER := preload("res://fx/fx_slash.gdshader")
const SHADER_ADD := preload("res://fx/fx_slash_add.gdshader")
const SHADER_TOP := preload("res://fx/fx_slash_top.gdshader")

@export var radius := 1.6
## -1 = stays at `radius`
@export var radius_to := -1.0
@export var arc_deg := 160.0
@export var width := 0.3
@export var skew := 1.6
@export var curl := 0.0
@export_range(0.0, 1.0) var cross := 0.0
@export var offset := Vector3.ZERO
@export var yaw_deg := 0.0
@export var tilt_deg := 0.0
@export var roll_deg := 0.0
@export var mirror := false
## timing, shares of the life: the head crosses the arc in `sweep_in`, holds `hold`, then the tail erodes to the head
@export_range(0.02, 0.9) var sweep_in := 0.2
@export_range(0.0, 0.9) var hold := 0.12
## noise along the erosion front (0 = a clean cut)
@export_range(0.0, 1.0) var erode_noise := 0.45
## how far the visible arc trails behind the head while it sweeps (share of the arc)
@export_range(0.05, 1.0) var trail := 0.85
## look
@export var steps := 3
@export_range(0.0, 1.0) var core := 0.32
@export_range(0.0, 0.5) var rim := 0.08
@export_range(0.0, 1.0) var streaks := 0.5
@export var streak_tex := "lib_noise_streaks"
@export var tail_alpha := 1.2
@export var glow := 1.2
## a dark line on the inner edge (0 = none; 0.05 to 0.12 for an inked look)
@export_range(0.0, 0.3) var ink_line := 0.0
## flurry
@export var count := 1
@export var count_yaw := 0.0
@export var count_roll := 0.0
@export var count_delay := 0.06
@export var count_scale := 1.0
@export var segments := 64


func _init() -> void:
	life = 0.4
	ramp_lo = 0.5
	ramp_hi = 1.0
	on_top = false


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mesh := _mesh()
	for i in maxi(count, 1):
		var mi := MeshInstance3D.new()
		mi.mesh = mesh
		var m := ShaderMaterial.new()
		m.shader = SHADER
		m.set_shader_parameter("ramp_tex", inst.ramp)
		m.set_shader_parameter("streak_tex", inst.lib.tex(streak_tex))
		m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
		m.set_shader_parameter("ramp_lo", ramp_lo)
		m.set_shader_parameter("ramp_hi", ramp_hi)
		m.set_shader_parameter("brightness", brightness * intensity)
		m.set_shader_parameter("opacity", opacity)
		m.set_shader_parameter("steps", float(maxi(steps, 1)))
		m.set_shader_parameter("core", core)
		m.set_shader_parameter("rim", rim)
		m.set_shader_parameter("streaks", streaks)
		m.set_shader_parameter("tail_alpha", tail_alpha)
		m.set_shader_parameter("glow", glow)
		m.set_shader_parameter("outline", ink_line)
		m.set_shader_parameter("erode_noise", erode_noise)
		m.set_shader_parameter("cross_alpha", cross)
		m.set_shader_parameter("seed", float(i) * 0.37 + inst.rng.randf())
		m.render_priority = (1 if additive else 0) + priority + (2 if on_top else 0)
		if additive:
			m.shader = SHADER_ADD
		elif on_top:
			m.shader = SHADER_TOP
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		mi.extra_cull_margin = 16.0
		mi.set_meta("i", i)
		root.add_child(mi)
	return root


## The band (and the cross band): U 0 at the tail .. 1 at the head, V 0 on the outer (cutting) edge .. 1 inner edge;
## vertex colour r = 1 on the cross band (it fades by `cross`).
func _mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := maxi(segments, 8)
	var span := deg_to_rad(clampf(arc_deg, 5.0, 359.0))
	for band in (2 if cross > 0.0 else 1):
		var rows: Array = []
		for i in n + 1:
			var u := float(i) / n
			var a := -span * 0.5 + span * u
			var w := width * pow(maxf(sin(PI * pow(u, 1.0 / maxf(skew, 0.05))), 0.0), 0.75)
			var c := Vector3(cos(a), curl * (u - 0.5), sin(a))
			var outer := c
			var inner := Vector3(c.x * (1.0 - w), c.y, c.z * (1.0 - w))
			if band == 1:  # the cross band: the same width standing up, centred on the arc
				var mid := Vector3(c.x * (1.0 - w * 0.5), c.y, c.z * (1.0 - w * 0.5))
				outer = mid + Vector3.UP * w * 0.5
				inner = mid - Vector3.UP * w * 0.5
			rows.append([outer, inner, u])
		for i in n:
			var r0: Array = rows[i]
			var r1: Array = rows[i + 1]
			var quad := [[r0[0], r0[2], 0.0], [r1[0], r1[2], 0.0], [r0[1], r0[2], 1.0],
				[r1[0], r1[2], 0.0], [r1[1], r1[2], 1.0], [r0[1], r0[2], 1.0]]
			for q in quad:
				st.set_color(Color(float(band), 0, 0, 1))
				st.set_uv(Vector2(q[1], q[2]))
				st.set_normal(Vector3.UP if band == 0 else Vector3.BACK)
				st.add_vertex(q[0])
	return st.commit()


## Head, tail and alpha of copy `i` at local time `t`: [head u, tail u, alpha, k].
func timing(t: float, i: int) -> Array:
	var tl := t - count_delay * i
	var k := clampf(tl / maxf(life, 0.001), 0.0, 1.0)
	if tl < 0.0:
		return [0.0, 0.0, 0.0, 0.0]
	var kin := clampf(k / maxf(sweep_in, 0.001), 0.0, 1.0)
	var head := 1.0 - pow(1.0 - kin, 3.0)  # fast out, hard stop
	head = head * 1.04
	var tail := head - trail
	var kout := clampf((k - sweep_in - hold) / maxf(1.0 - sweep_in - hold, 0.001), 0.0, 1.0)
	tail = lerpf(tail, 1.06, pow(kout, 0.8))
	return [head, tail, 1.0, k]


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	for c in node.get_children():
		var mi := c as MeshInstance3D
		var i: int = mi.get_meta("i")
		var tm := timing(t, i)
		var k: float = tm[3]
		mi.visible = float(tm[2]) > 0.0 and t - count_delay * i < life
		if not mi.visible:
			continue
		var r := radius * pow(count_scale, i)
		if radius_to >= 0.0:
			r = lerpf(radius, radius_to, ease_k(k, 2.0)) * pow(count_scale, i)
		var yaw := deg_to_rad(yaw_deg + count_yaw * i)
		var b := Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, deg_to_rad(tilt_deg)) * Basis(Vector3.FORWARD, deg_to_rad(roll_deg + count_roll * i))
		if mirror:
			b = b * Basis.from_scale(Vector3(1, 1, -1))
		b = b * Basis.from_scale(Vector3(r, r, r))
		mi.transform = Transform3D(b * sc, offset * sc)
		var m := mi.material_override as ShaderMaterial
		m.set_shader_parameter("head", tm[0])
		m.set_shader_parameter("tail", tm[1])
		m.set_shader_parameter("k", k)
