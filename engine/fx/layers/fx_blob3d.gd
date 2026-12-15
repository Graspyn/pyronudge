extends "res://fx/layers/fx_layer.gd"
## 3D toon volume: a cluster of noise-displaced spheres, cel-lit from the effect ramp with a dark
## outline. Starts hot (fire), cools patchily into smoke, then burns away with a dissolve edge.
## This is what makes explosions, smoke puffs, fireballs and magic bursts read as solid 3D shapes.

@export var count := 7
@export var offset := Vector3.ZERO
@export var spread := 0.45          ## cluster radius
@export var flatten := 0.6          ## vertical squash of the cluster layout
@export var outward := 0.6          ## how far blobs travel out over life
@export var rise := 0.5             ## how far they rise over life
@export var size_from := 0.2
@export var size_to := 0.9
@export var size_jitter := 0.35
@export var pop := 0.2
@export var size_ease := 3.0
@export var displace := 0.12
@export var noise_scale := 0.55
@export var flow := 0.35
@export var heat_from := 1.2
@export var heat_to := -0.3
@export var heat_ease := 1.6         ## > 1 cools fast early
@export var dissolve_from := 0.0
@export var dissolve_to := 1.05
@export var dissolve_start := 0.45   ## share of life before the burn-away begins
@export var outline_width := 0.022
@export var core_first := true       ## biggest blob in the middle, smaller ones around
@export var copy_delay := 0.0
@export var segments := 40
@export var facet := 0.0
@export var smoke_lo := 0.14
@export var smoke_hi := 0.33
@export var dissolve_pow := 1.3
## cel shading (spec 92a, the `cel` group of the material stack: steps, light, soft, rim, rim_value, rim_glow, core,
## core_glow, outline, outline_value): the light in `steps` hard steps from the layer's ramp_lo (default 0.42, when left
## at 0) to its ramp_hi (default 0.82, when left at 1), a soft rim light, a white-hot core facing the camera that blooms
## in the anime pack, and the outline pass in the colour at `outline_value`. Empty = as before.
@export var cel := {}

const MatStack := preload("res://fx/fx_material.gd")
static var _mesh_cache: Dictionary = {}


static func blob_mesh(seg: int) -> Mesh:
	if not _mesh_cache.has(seg):
		var s := SphereMesh.new()
		s.radius = 0.5; s.height = 1.0; s.radial_segments = seg; s.rings = seg / 2
		_mesh_cache[seg] = s
	return _mesh_cache[seg]


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var root := Node3D.new()
	var cu := MatStack.cel_uniforms(cel)
	# cel (spec 92a) draws with its own shader pair, so blobs without it keep their shaders exactly as they were
	var body_sh: Shader = load("res://fx/fx_toon3d.gdshader" if cu.is_empty() else "res://fx/fx_toon3d_cel.gdshader")
	var line_sh: Shader = load("res://fx/fx_outline3d.gdshader" if cu.is_empty() else "res://fx/fx_outline3d_cel.gdshader")
	var noise: Texture2D = inst.lib.tex("noise_fbm")
	for i in count:
		var mi := MeshInstance3D.new()
		mi.mesh = blob_mesh(segments)
		var m := ShaderMaterial.new()
		m.shader = body_sh
		m.set_shader_parameter("ramp_tex", inst.ramp)
		m.set_shader_parameter("noise_tex", noise)
		var ol := ShaderMaterial.new()
		ol.shader = line_sh
		ol.set_shader_parameter("ramp_tex", inst.ramp)
		ol.set_shader_parameter("noise_tex", noise)
		m.next_pass = ol
		var no := Vector3(rng.randf() * 10.0, rng.randf() * 10.0, rng.randf() * 10.0)
		for mm in [m, ol]:
			mm.set_shader_parameter("displace", displace)
			mm.set_shader_parameter("noise_scale", noise_scale)
			mm.set_shader_parameter("noise_offset", no)
			mm.set_shader_parameter("flow", flow)
		m.set_shader_parameter("facet", facet)
		m.set_shader_parameter("smoke_lo", smoke_lo)
		m.set_shader_parameter("smoke_hi", smoke_hi)
		for u in cu:
			m.set_shader_parameter(u, cu[u])
		if not cu.is_empty():
			m.set_shader_parameter("fire_lo", ramp_lo if ramp_lo > 0.0 else 0.42)
			m.set_shader_parameter("fire_hi", ramp_hi if ramp_hi < 1.0 else 0.82)
			ol.set_shader_parameter("line_value", cu["cel_outline_value"])
			ol.set_shader_parameter("dark", 0.7)
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var dir := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.4, 1) * flatten, rng.randf_range(-1, 1)).normalized()
		var r := 0.0 if (core_first and i == 0) else spread * sqrt(rng.randf_range(0.3, 1.0))
		var sz := 1.0 if (core_first and i == 0) else rng.randf_range(0.55, 0.85)
		mi.set_meta("p", offset + dir * r)
		mi.set_meta("dir", dir)
		mi.set_meta("sz", sz * (1.0 + rng.randf_range(-size_jitter, size_jitter) * 0.5))
		mi.set_meta("d", i * copy_delay + rng.randf_range(0.0, copy_delay))
		mi.set_meta("hj", rng.randf_range(-0.12, 0.12))
		root.add_child(mi)
	return root


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	for c in node.get_children():
		var mi := c as MeshInstance3D
		var lt: float = t - float(mi.get_meta("d"))
		var k := clampf(lt / maxf(life - float(mi.get_meta("d")), 0.001), 0.0, 1.0)
		mi.visible = lt >= 0.0
		var g := ease_back(minf(k / 0.35, 1.0), pop) if pop > 0.0 else ease_k(k, size_ease)
		var s: float = lerpf(size_from, size_to, ease_k(k, size_ease) if pop <= 0.0 else g * 0.55 + ease_k(k, size_ease) * 0.45)
		s *= float(mi.get_meta("sz"))
		var p: Vector3 = mi.get_meta("p") + (mi.get_meta("dir") as Vector3) * outward * ease_k(k, 2.0) + Vector3.UP * rise * ease_k(k, 1.4)
		mi.transform = Transform3D(Basis.from_scale(Vector3.ONE * s * sc), p * sc)
		var heat := lerpf(heat_from, heat_to, ease_k(k, heat_ease)) + float(mi.get_meta("hj"))
		var dk := clampf((k - dissolve_start) / maxf(1.0 - dissolve_start, 0.001), 0.0, 1.0)
		var dis := lerpf(dissolve_from, dissolve_to, pow(dk, dissolve_pow)) if dk > 0.0 else dissolve_from
		mi.transform = mi.transform.scaled_local(Vector3.ONE * (1.0 - 0.45 * dk))  # puffs shrink while they burn away
		var m := mi.material_override as ShaderMaterial
		var ol := m.next_pass as ShaderMaterial
		m.set_shader_parameter("heat", heat)
		m.set_shader_parameter("dissolve", dis)
		m.set_shader_parameter("fx_time", lt)
		ol.set_shader_parameter("dissolve", dis)
		ol.set_shader_parameter("fx_time", lt)
		ol.set_shader_parameter("width", outline_width / maxf(s, 0.05))
