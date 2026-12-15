extends "res://fx/layers/fx_layer.gd"
## Lit smoke (work package 80b): `count` flipbook puffs that take light from the scene (the key light and the
## effect's light layers), with a hot start that glows and cools into smoke. Usable by every pack: `toon` gives the
## stylized look (light in `toon_steps` steps, hard edge, dark outline of `toon_outline`).
## Where puffs are born (`emit`): point (a ball of `radius` around `offset`), ring (on a ring of `radius` around
## `offset`, flat on the ground plane, pushed outward by `outward`: a dust ring), column (along `offset` .. `offset` +
## up * `height`: a rising plume), disc (anywhere on a flat disc of `radius` round `offset`: a pool of fire burning on
## the ground), line (along `offset` .. `offset` + `line`, `radius` to either side: fire along a fissure). They are born over `emit_time` s (0 = all at once), each lives `puff_life` s
## (`life_jitter` shortens some), moves along `direction` at `speed_min`..`speed_max` within `spread` degrees, slows by
## `drag` (per second, exponential), rises at `rise` m/s and grows from `size_from` to `size_to` (ease `grow`).
## The flipbook `texture` (`grid`, `frames`) plays once over each puff's life. Light: `bulge`, `detail`, `wrap`,
## `back` (see fx_smoke.gdshader). Colour: `color_at` (smoke), `heat_from` -> `heat_to` with `heat` and `heat_decay`.

const SHADER := preload("res://fx/fx_smoke.gdshader")

@export var texture := "fb_cloud"
@export var grid := Vector2i(8, 8)
@export var frames := 64
@export var count := 12
@export_enum("point", "ring", "column", "disc", "line") var emit: String = "point"
@export var offset := Vector3(0, 0.3, 0)
## emit line (spec 96a): the line's other end, from `offset` (m, in the layer's frame)
@export var line := Vector3(2, 0, 0)
@export var radius := 0.3
@export var height := 1.5
@export var emit_time := 0.0
@export var direction := Vector3.UP
@export_range(0.0, 180.0) var spread := 70.0
@export var speed_min := 0.5
@export var speed_max := 2.0
@export var outward := 0.0
@export var drag := 2.5
@export var rise := 0.4
@export var puff_life := 1.6
@export_range(0.0, 1.0) var life_jitter := 0.3
@export var size_from := 0.4
@export var size_to := 1.4
@export var size_jitter := 0.3
@export var grow := 2.0
@export var spin := 0.4  ## rad/s at most, either way
@export var fade_in := 0.1
@export var fade_out := 0.4
@export var color_at := 0.12
@export_range(0.0, 1.0) var smoke_sat := 0.35
@export_range(0.0, 1.0) var shade := 0.6
@export var heat_from := 1.0
@export var heat_to := 0.55
@export var heat := 0.0
@export var heat_decay := 6.0
@export var bulge := 0.8
@export var detail := 1.5
@export var wrap := 0.5
@export var back := 0.3
@export var toon_steps := 3  ## with `toon` (stylized): the light in this many steps, a hard edge and a dark outline
@export var toon_outline := 0.04
@export var depth_fade := 0.4
## Simulated flipbooks (`lib_sim_*`, with `<texture>_mv` and `<texture>_n` next to them): `motion` blends frames along
## the baked motion (1 = as measured; smooth at any play speed), `normal_map` lights the puff with the baked normals
## (mixed by this amount). Both 0 = as before; without the companion sheet each stays off.
@export_range(0.0, 2.0) var motion := 0.0
@export_range(0.0, 1.0) var normal_map := 0.0
## cel shading (spec 92a, the `cel` group of the material stack): the puff unlit, coloured from the palette between
## `ramp_lo` and `ramp_hi` in `steps` hard tone steps from the key light, a hard edge, a soft `rim` light, a white-hot
## `core` that cools over each puff's life (it blooms in the anime pack) and an `outline` ring at the edge. Overrides
## `toon`. Empty = as before.
@export var cel := {}

const MatStack := preload("res://fx/fx_material.gd")
const Curl := preload("res://fx/fx_curl.gd")

## Six-way lit sheets (spec 92b, library `lib_lit_*` with `<texture>_6a` and `<texture>_6b`): `six_way` lights each
## puff from the baked six-way light sheets, so the key light and the effect's light layers light it from their real
## direction with the smoke's own self-shadowing (1 = fully; 0 = as before). `six_gain` scales that light.
## `sheet_glow` > 0 makes the sheet's fire glow by itself (from 6a's alpha), coloured from the palette between
## `glow_lo` and `glow_hi`; it fades with the puff. `loop_cycles` > 0 plays a looping sheet (fire_loop, smoke_column,
## poison_gas, plasma) that many times over a puff's life, each puff from its own phase. Without the sheets each stays off.
@export_range(0.0, 1.0) var six_way := 0.0
@export var six_gain := 1.0
@export var sheet_glow := 0.0
@export_range(0.0, 1.0) var glow_lo := 0.5
@export_range(0.0, 1.0) var glow_hi := 1.0
@export var loop_cycles := 0.0
## spec 96a, 0 = as before: with `sheet_glow`, how far the puff burns as fire instead of lit smoke. Under the sheet's
## glow the smoke colour goes dark, so the key light and the effect's lights no longer wash the flame to a cream dust,
## and the glow's faint body is lifted. 1 for fire that burns on the ground (lib_lit_fire_loop, lib_lit_fire_burst).
@export_range(0.0, 1.0) var fire := 0.0
## Sheets that stand on the floor (library anchor `bottom`: fire_loop, smoke_column, dust_burst, poison_gas, ice_mist):
## `upright` keeps every card upright (a slight tilt, no spin) with the bottom of its frame on the puff's point, so the
## flat base of the simulation stays on the ground instead of turning with the card.
@export var upright := false
## Finishing (spec 93c), both 0 = as before: `curl` m/s of curl-noise flow carries each puff (smoke curls and drifts
## apart instead of moving on straight lines), in swirls about `curl_scale` m across that change at `curl_speed`.
## `dissolve` > 0: over that share of the end of each puff's life it is eaten from its thin edges inwards, instead of
## only fading out (the alpha fade still runs).
@export var curl := 0.0
@export var curl_scale := 1.2
@export var curl_speed := 0.3
@export_range(0.0, 1.0) var dissolve := 0.0


func _init() -> void:
	life = 2.0


func tail() -> float:
	return 0.0


func build(inst) -> Node3D:
	var sc: float = inst.scale_mul
	var rng: RandomNumberGenerator = inst.rng
	var root := Node3D.new()
	var m := ShaderMaterial.new()
	m.shader = SHADER
	m.set_shader_parameter("main_tex", inst.lib.tex(texture))
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("grid", Vector2(grid))
	m.set_shader_parameter("frames", float(maxi(frames, 1)))
	m.set_shader_parameter("color_at", color_at)
	m.set_shader_parameter("shade", shade)
	m.set_shader_parameter("smoke_sat", smoke_sat)
	m.set_shader_parameter("heat_from", heat_from)
	m.set_shader_parameter("heat_to", heat_to)
	m.set_shader_parameter("heat_decay", heat_decay)
	m.set_shader_parameter("heat", heat * intensity * brightness)
	m.set_shader_parameter("bulge", bulge)
	m.set_shader_parameter("detail", detail)
	m.set_shader_parameter("wrap", wrap)
	m.set_shader_parameter("back", back)
	m.set_shader_parameter("toon", float(maxi(toon_steps, 1)) if toon else 0.0)
	m.set_shader_parameter("outline", toon_outline if toon else 0.0)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("depth_fade", depth_fade * sc)
	if motion > 0.0 and inst.lib.has_tex(texture + "_mv"):
		m.set_shader_parameter("mv_tex", inst.lib.tex(texture + "_mv"))
		m.set_shader_parameter("motion", motion)
	if normal_map > 0.0 and inst.lib.has_tex(texture + "_n"):
		m.set_shader_parameter("nrm_tex", inst.lib.tex(texture + "_n"))
		m.set_shader_parameter("normal_map", normal_map)
	var cu := MatStack.cel_uniforms(cel)
	for u in cu:
		m.set_shader_parameter(u, cu[u])
	if not cu.is_empty():
		m.set_shader_parameter("cel_lo", ramp_lo)
		m.set_shader_parameter("cel_hi", ramp_hi)
		m.set_shader_parameter("cel_bright", brightness * intensity)
	var lit_sheets: bool = (six_way > 0.0 or sheet_glow > 0.0) and inst.lib.has_tex(texture + "_6a") and inst.lib.has_tex(texture + "_6b")
	if lit_sheets:
		m.set_shader_parameter("six_a_tex", inst.lib.tex(texture + "_6a"))
		m.set_shader_parameter("six_b_tex", inst.lib.tex(texture + "_6b"))
		m.set_shader_parameter("six_way", six_way)
		m.set_shader_parameter("six_gain", six_gain)
		m.set_shader_parameter("sheet_glow", sheet_glow * intensity * brightness)
		m.set_shader_parameter("glow_lo", glow_lo)
		m.set_shader_parameter("glow_hi", glow_hi)
		m.set_shader_parameter("fire", fire)
	var exact: bool = lit_sheets or loop_cycles > 0.0
	if exact:
		m.set_shader_parameter("exact_frame", 1.0)
		m.set_shader_parameter("loop", 1.0 if loop_cycles > 0.0 else 0.0)
	m.render_priority = priority + (2 if on_top else 0)
	var mi := MeshInstance3D.new()
	mi.set_meta("exact", exact)
	mi.name = "Smoke"
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	root.add_child(mi)
	var puffs := []
	var dir := direction.normalized() if direction.length() > 0.0001 else Vector3.UP
	for i in maxi(count, 0):
		var born := (float(i) / maxf(count - 1, 1)) * maxf(emit_time, 0.0) if count > 1 else 0.0
		var p := offset
		var v := _cone(rng, dir, spread) * rng.randf_range(speed_min, speed_max)
		match emit:
			"ring":
				var ang := rng.randf() * TAU
				var radial := Vector3(cos(ang), 0, sin(ang))
				p += radial * radius * rng.randf_range(0.85, 1.0)
				v += radial * outward * rng.randf_range(0.6, 1.0)
			"column":
				p += Vector3.UP * height * rng.randf() + _ball(rng) * radius
			"disc":
				var da := rng.randf() * TAU
				p += Vector3(cos(da), 0, sin(da)) * radius * sqrt(rng.randf())
			"line":
				# spread evenly along the line (each puff its own stretch, jittered), radius to either side
				var lk := (float(i) + rng.randf()) / maxf(count, 1)
				var side := line.cross(Vector3.UP).normalized() if line.cross(Vector3.UP).length() > 0.0001 else Vector3.RIGHT
				p += line * lk + side * radius * rng.randf_range(-1.0, 1.0)
			_:
				p += _ball(rng) * radius
				if outward != 0.0:
					v += (p - offset).normalized() * outward * rng.randf_range(0.6, 1.0)
		puffs.append({"born": born, "p": p * sc, "v": v * sc,
			"life": maxf(puff_life * (1.0 - life_jitter * rng.randf()), 0.05),
			"size": (1.0 + size_jitter * rng.randf_range(-1.0, 1.0)) * sc, "rot": rng.randf() * TAU,
			"spin": rng.randf_range(-spin, spin), "f0": rng.randf() * 0.08, "sc": sc})
	root.set_meta("puffs", puffs)
	return root


static func _ball(rng: RandomNumberGenerator) -> Vector3:
	var d := Vector3(rng.randfn(), rng.randfn(), rng.randfn())
	return d.normalized() * pow(rng.randf(), 1.0 / 3.0) if d.length() > 0.0001 else Vector3.ZERO


static func _cone(rng: RandomNumberGenerator, axis: Vector3, deg: float) -> Vector3:
	var c := cos(deg_to_rad(deg))
	var z := rng.randf_range(c, 1.0)
	var phi := rng.randf() * TAU
	var r := sqrt(maxf(1.0 - z * z, 0.0))
	var local := Vector3(r * cos(phi), z, r * sin(phi))
	var x := axis.cross(Vector3.FORWARD if absf(axis.z) < 0.95 else Vector3.RIGHT).normalized()
	var y := axis
	var zz := x.cross(y).normalized()
	return (x * local.x + y * local.y + zz * local.z).normalized()


## Where a puff is `a` s after its birth (no randomness here: a held frame is the same picture every time).
func puff_pos(pf: Dictionary, a: float) -> Vector3:
	var k := (1.0 - exp(-drag * a)) / drag if drag > 0.0001 else a
	return (pf["p"] as Vector3) + (pf["v"] as Vector3) * k + Vector3.UP * rise * a * float(pf["sc"])


func update(inst, node: Node3D, t: float) -> void:
	var mi: MeshInstance3D = node.get_node("Smoke")
	var cb: Basis = node.global_transform.basis.inverse() * inst.camera.global_transform.basis
	var right := cb.x.normalized()
	var up := cb.y.normalized()
	var fwd := cb.z.normalized()  # towards the camera
	var eye: Vector3 = node.global_transform.affine_inverse() * inst.camera.global_position
	var live := []
	for pf in node.get_meta("puffs"):
		var a: float = t - float(pf["born"])
		var pl: float = pf["life"]
		if a < 0.0 or a > pl:
			continue
		var k := a / pl
		var alpha := fade(k, fade_in, fade_out)
		if alpha <= 0.001:
			continue
		var pos := puff_pos(pf, a)
		if curl != 0.0:
			pos += Curl.drift(func(x: float) -> Vector3: return puff_pos(pf, x), a, curl * float(pf["sc"]),
				curl_scale * float(pf["sc"]), curl_speed, float(pf["rot"]))
		live.append([pos.distance_squared_to(eye), pos, k, alpha, pf])
	live.sort_custom(func(x, y): return x[0] > y[0])  # far first: blended puffs draw back to front
	if live.is_empty():
		mi.mesh = null
		return
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var uv := [Vector2(0, 1), Vector2(1, 1), Vector2(1, 0), Vector2(0, 0)]
	var exact: bool = mi.get_meta("exact", false)
	var nf := float(maxi(frames, 1))
	for l in live:
		var pf: Dictionary = l[4]
		var k: float = l[2]
		var s: float = lerpf(size_from, size_to, ease_k(k, grow)) * float(pf["size"]) * 0.5
		var ang: float = float(pf["rot"]) + float(pf["spin"]) * k * float(pf["life"])
		if upright:
			ang = (fposmod(float(pf["rot"]), TAU) / TAU - 0.5) * 0.24
		var r := right * cos(ang) + up * sin(ang)
		var u := up * cos(ang) - right * sin(ang)
		var c: Vector3 = l[1]
		if upright:
			c += u * s * 0.95
		var pts := [c - r * s - u * s, c + r * s - u * s, c + r * s + u * s, c - r * s + u * s]
		var dis := 0.0
		if dissolve > 0.0 and k > 1.0 - dissolve:
			dis = pow((k - (1.0 - dissolve)) / dissolve, 1.2)
		var col := Color(k, clampf(float(pf["f0"]) + k * (1.0 - float(pf["f0"])), 0.0, 0.999), dis, l[3])
		var fr := 0.0
		if exact:
			if loop_cycles > 0.0:  # each puff from its own phase (from its random turn: no new random numbers)
				fr = fposmod(float(pf["rot"]) * 7.31 / TAU + k * loop_cycles, 1.0) * nf
			else:
				fr = col.g * nf
		for idx in [0, 1, 2, 0, 2, 3]:
			st.set_color(col)
			st.set_uv(uv[idx])
			if exact:
				st.set_uv2(Vector2(fr, 0.0))
			st.set_normal(fwd)
			st.set_tangent(Plane(r, 1.0))
			st.add_vertex(pts[idx])
	mi.mesh = st.commit()
