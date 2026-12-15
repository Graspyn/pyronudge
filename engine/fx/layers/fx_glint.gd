extends "res://fx/layers/fx_layer.gd"
## Glints (spec 92a, docs/anime-look.md): star sparkles drawn by the shader, crisp at any size: `points` (4, 6 or 8)
## thin pointed rays, shorter rays between them (`secondary`, share of the length; 0 = none), a soft round core, each
## popping in (`pop`), turning (`spin`, degrees per second either way) and flickering (`flicker` times a second by
## `flicker_amount`). `count` glints are born over the first `spread` of the layer's life, each lives `glint_life` s
## (`life_jitter` shortens some), placed by `emit` around `offset`: ball (inside `radius`), shell (on its surface), ring
## (on a flat ring of `radius`) or line (along `line_to` from `offset`). They rise at `rise` m/s and drift outward at
## `drift` m/s. Colour: the palette from `ramp_lo` (ray tips) to `ramp_hi` (core); the core is `glow` times brighter
## (it blooms in the anime pack). Additive by default: glints are small highlights.

const SHADERS := {"add": preload("res://fx/fx_glint_add.gdshader"), "mix": preload("res://fx/fx_glint.gdshader"),
	"add_top": preload("res://fx/fx_glint_add_top.gdshader"), "mix_top": preload("res://fx/fx_glint_top.gdshader")}

@export var count := 5
@export_enum("ball", "shell", "ring", "line") var emit: String = "ball"
@export var offset := Vector3(0, 1.0, 0)
@export var radius := 0.8
@export var line_to := Vector3(0, 2.0, 0)
@export var size := 0.5
@export_range(0.0, 1.0) var size_jitter := 0.4
@export var points := 4
@export_range(0.0, 1.0) var secondary := 0.45
@export_range(0.01, 0.4) var thin := 0.07
@export_range(0.0, 1.0) var core := 0.22
@export var spin := 40.0
@export var flicker := 14.0
@export_range(0.0, 1.0) var flicker_amount := 0.45
@export var glint_life := 0.32
@export_range(0.0, 1.0) var life_jitter := 0.35
@export_range(0.0, 1.0) var spread := 0.5
@export var pop := 0.35
@export var rise := 0.0
@export var drift := 0.0
@export var glow := 0.8


func _init() -> void:
	life = 0.6
	additive = true
	ramp_lo = 0.7
	ramp_hi = 1.0


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var root := Node3D.new()
	var m := ShaderMaterial.new()
	m.shader = SHADERS[("add" if additive else "mix") + ("_top" if on_top else "")]
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("axes", float(clampi(points, 2, 8)) * 0.5)
	m.set_shader_parameter("secondary", secondary)
	m.set_shader_parameter("thin", thin)
	m.set_shader_parameter("core", core)
	m.set_shader_parameter("glow", glow)
	m.render_priority = (1 if additive else 0) + priority + (2 if on_top else 0)
	var mi := MeshInstance3D.new()
	mi.name = "Glints"
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	root.add_child(mi)
	var gl := []
	var n := maxi(count, 0)
	for i in n:
		var born := (float(i) / maxf(n - 1, 1)) * spread * life if n > 1 else 0.0
		born += rng.randf_range(0.0, 0.5) * spread * life / maxf(n, 1)
		var p := offset
		var dir := Vector3(rng.randfn(), rng.randfn(), rng.randfn()).normalized()
		match emit:
			"shell":
				p += dir * radius
			"ring":
				var a := rng.randf() * TAU
				dir = Vector3(cos(a), 0, sin(a))
				p += dir * radius * rng.randf_range(0.85, 1.0)
			"line":
				p = offset.lerp(line_to, rng.randf()) + dir * radius * 0.25 * rng.randf()
			_:
				p += dir * radius * pow(rng.randf(), 1.0 / 3.0)
		gl.append({"born": born, "p": p, "dir": dir, "life": glint_life * (1.0 - life_jitter * rng.randf()),
			"size": size * (1.0 + size_jitter * rng.randf_range(-1.0, 0.6)), "rot": rng.randf() * TAU / float(maxi(points, 2)),
			"spin": deg_to_rad(spin) * rng.randf_range(-1.0, 1.0), "ph": rng.randf() * TAU})
	root.set_meta("glints", gl)
	return root


func tail() -> float:
	return glint_life


func update(inst, node: Node3D, t: float) -> void:
	var mi: MeshInstance3D = node.get_node("Glints")
	var sc: float = inst.scale_mul
	var cb: Basis = node.global_transform.basis.inverse() * inst.camera.global_transform.basis
	var right := cb.x.normalized()
	var up := cb.y.normalized()
	var fwd := cb.z.normalized()
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var any := false
	var uv := [Vector2(0, 1), Vector2(1, 1), Vector2(1, 0), Vector2(0, 0)]
	for g in node.get_meta("glints"):
		var a: float = t - float(g["born"])
		var gl: float = g["life"]
		if a < 0.0 or a > gl:
			continue
		var k := a / gl
		# pop in with an overshoot, hold, shrink away over the last 40 %
		var s := ease_back(minf(k / 0.25, 1.0), pop) if pop > 0.0 else ease_k(minf(k / 0.2, 1.0), 2.0)
		s *= 1.0 - ease_k(clampf((k - 0.6) / 0.4, 0.0, 1.0), 0.6)
		s *= float(g["size"]) * 0.5 * sc
		if s <= 0.0001:
			continue
		var f := 1.0 - flicker_amount * (0.5 + 0.5 * sin(float(g["ph"]) + a * flicker * TAU))
		var pos: Vector3 = ((g["p"] as Vector3) + (g["dir"] as Vector3) * drift * a + Vector3.UP * rise * a) * sc
		var ang: float = float(g["rot"]) + float(g["spin"]) * a
		var r := right * cos(ang) + up * sin(ang)
		var u := up * cos(ang) - right * sin(ang)
		var pts := [pos - r * s - u * s, pos + r * s - u * s, pos + r * s + u * s, pos - r * s + u * s]
		var col := Color(f, 0, 0, 1.0)
		for idx in [0, 1, 2, 0, 2, 3]:
			st.set_color(col)
			st.set_uv(uv[idx])
			st.set_normal(fwd)
			st.add_vertex(pts[idx])
		any = true
	mi.mesh = st.commit() if any else null
