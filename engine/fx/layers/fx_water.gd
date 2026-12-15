extends "res://fx/layers/fx_layer.gd"
## Water layer (docs/tendrils-water-pull.md): a body of water on the floor, drawn by fx_water.gdshader. It spreads out
## from the centre, can well up into a mound (`swell`), draw down into a whirlpool (`whirl`) and turn (`swirl`), with
## ripples running in and foam streaks spiralling to the throat. Lit by the stage, coloured by the palette ramp between
## `ramp_lo` (deep water) and `ramp_hi` (foam).
##
## `keys` animates `radius`, `swell`, `whirl`, `swirl`, `foam` and `ripple` over the life, like the material stack's keys:
## {"whirl": [[0, 0], [0.5, 0.9, 2], [1, 0]], ...}, k 0 at the layer's start and 1 at the end of its life, an optional
## third number eases into the key. The swirl is integrated over time, so a swirl that speeds up keeps turning on.
## Events: `hit` is `splashes` splashes on the water between `splash_from` and `splash_to` (shares of the life), at
## `splash_at` of the radius: a sprite with a splash flipbook and `spawn_from` this layer's id plays at each of them.

const KEYED := ["radius", "swell", "whirl", "swirl", "foam", "ripple"]

@export var offset := Vector3.ZERO
@export var radius := 2.0
@export var swell := 0.0
@export var swell_width := 0.35
@export var whirl := 0.0
@export var whirl_width := 0.22
## radians per second at the rim (the throat turns faster)
@export var swirl := 1.5
@export var spiral := 1.6
@export var arms := 3
@export var inflow := 0.25
@export var ripple := 0.03
@export var ripple_freq := 7.0
@export var ripple_speed := 1.2
@export var foam := 0.6
@export var foam_scale := 1.0
@export var edge_foam := 0.6
@export var depth_value := 0.0
@export var roughness := 0.08
@export var specular := 0.8
@export_range(0.0, 1.0) var clarity := 0.15
@export var flow_texture := "lib_noise_streaks"
@export var foam_texture := "lib_noise_cells"
@export var segments := 96
@export var rings := 48
## shares of the life spent spreading out from the centre and shrinking back (used when `keys` has no radius)
@export var grow_in := 0.15
@export var grow_ease := 3.0
@export var shrink_out := 0.2
@export var fade_in := 0.0
@export var fade_out := 0.15
@export var splashes := 0
@export_range(0.0, 1.0) var splash_from := 0.1
@export_range(0.0, 1.0) var splash_to := 0.8
@export_range(0.0, 1.5) var splash_at := 0.75
@export var keys := {}

const SHADER := preload("res://fx/fx_water.gdshader")
static var _disc := {}


## A unit disc in the XZ plane, dense towards the middle (where the funnel bends): U angle, V radius.
static func disc(nu: int, nv: int) -> ArrayMesh:
	var key := "%d|%d" % [nu, nv]
	if _disc.has(key):
		return _disc[key]
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for j in nv + 1:
		var v := float(j) / float(nv)
		var r := v * v * 0.6 + v * 0.4
		for i in nu + 1:
			var u := float(i) / float(nu)
			st.set_uv(Vector2(u, v))
			st.set_normal(Vector3.UP)
			st.add_vertex(Vector3(cos(u * TAU) * r, 0.0, sin(u * TAU) * r))
	for j in nv:
		for i in nu:
			var a := j * (nu + 1) + i
			var b := a + nu + 1
			st.add_index(a)
			st.add_index(b)
			st.add_index(a + 1)
			st.add_index(a + 1)
			st.add_index(b)
			st.add_index(b + 1)
	var m := st.commit()
	_disc[key] = m
	return m


## A keyed value at life share `k` (the layer's own value when it has no keys for it).
func value(name: String, k: float) -> float:
	var own := float(get(name))
	if keys.has(name):
		return float(preload("res://fx/fx_material.gd").sample(keys[name], k, own))
	if name == "radius":
		var g := ease_k(clampf(k / maxf(grow_in, 0.001), 0.0, 1.0), grow_ease)
		var s := 1.0 - ease_k(clampf((k - (1.0 - shrink_out)) / maxf(shrink_out, 0.001), 0.0, 1.0), 2.0) if shrink_out > 0.0 else 1.0
		return own * g * s
	return own


## The angle turned by local time `t` (radians at the rim): the keyed swirl speed summed in small steps.
func turned(t: float) -> float:
	if not keys.has("swirl"):
		return swirl * t
	var n := 48
	var dt := t / float(n)
	var a := 0.0
	for i in n:
		a += value("swirl", ((float(i) + 0.5) * dt) / maxf(life, 0.001)) * dt
	return a


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mi := MeshInstance3D.new()
	mi.name = "Water"
	mi.mesh = disc(maxi(segments, 8), maxi(rings, 4))
	var m := ShaderMaterial.new()
	m.shader = SHADER
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("flow_tex", inst.lib.tex(flow_texture))
	m.set_shader_parameter("foam_tex", inst.lib.tex(foam_texture))
	for p in ["ramp_lo", "ramp_hi", "opacity", "swell_width", "whirl_width", "ripple_freq", "ripple_speed", "spiral",
			"inflow", "foam_scale", "edge_foam", "depth_value", "roughness", "specular", "clarity"]:
		m.set_shader_parameter(p, get(p))
	m.set_shader_parameter("arms", float(arms))
	m.set_shader_parameter("brightness", brightness * intensity)
	m.render_priority = priority
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16.0
	mi.position = offset * inst.scale_mul + Vector3(0, 0.02, 0)
	root.add_child(mi)
	root.set_meta("mesh", mi)
	return root


func update(inst, node: Node3D, t: float) -> void:
	var mi: MeshInstance3D = node.get_meta("mesh")
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var r := maxf(value("radius", k), 0.001)
	var sm: float = inst.scale_mul if inst != null else 1.0
	mi.scale = Vector3(r, 1.0, r) * sm
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("radius_m", r * sm)
	m.set_shader_parameter("swell", value("swell", k))
	m.set_shader_parameter("whirl", value("whirl", k))
	m.set_shader_parameter("foam", value("foam", k))
	m.set_shader_parameter("ripple", value("ripple", k))
	m.set_shader_parameter("swirl_angle", turned(t))
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	m.set_shader_parameter("floor_y", inst.global_position.y if inst != null and inst.is_inside_tree() else 0.0)


func events(inst, _node: Node3D, kind: String) -> Array:
	if kind != "hit" or splashes <= 0:
		return []
	var sm: float = inst.scale_mul if inst != null else 1.0
	var out := []
	for i in splashes:
		var x := (float(i) + 0.5) / float(splashes)
		var k := lerpf(splash_from, splash_to, x)
		var a: float = inst.rng.randf() * TAU
		var rr: float = value("radius", k) * splash_at * (0.8 + 0.4 * inst.rng.randf())
		out.append({"t": k * life, "p": (offset + Vector3(cos(a) * rr, 0.05, sin(a) * rr)) * sm, "at": k * life})
	return out
