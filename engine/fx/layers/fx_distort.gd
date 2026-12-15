extends "res://fx/layers/fx_layer.gd"
## Distortion (work package 80b): bends the picture behind it, like the shock front of a blast or hot air.
## - ring: a lens-shaped band that grows from `size_from` to `size` (metres, radius) over the layer's life with an
##   ease-out of `grow` (> 1: fast at first). `thickness` is the band's half width as a share of the radius.
##   `facing` camera (a ring around the hit, seen from the front) or ground (flat on the floor, a ground shock).
## - heat: a soft patch of shimmer of radius `size` (`height` stretches it upward), the noise rising at `scroll`.
## - cone: a cone from the anchor along `direction`, `size` wide at its open end and `length` long, that bends the
##   picture at its silhouette (a dash, a blast cone); it grows from `size_from` to `size` too.
## `strength` is the shift as a share of the shape's feature on screen (the ring's band, the heat's noise cell, 15 % of
## the cone's radius): 1 moves the picture by about one feature, 0.3 to 0.8 reads as a real bend. Over time it pops in over `pop` s and falls off
## with `decay` (> 1: fast). `chroma` splits the colours along the shift, `rim` adds a faint glow of the palette colour
## at `color_at` where the bend is, `blur` reads a softer picture inside it. Drawn before the other layers of the
## effect: it bends the stage and the characters. Works in the web player (Compatibility) and in every capture.
## A dark core (spec 97b; ring and heat): `dark` 0..1 darkens the middle of the shape, out to `core` of the ring's
## radius (heat: of its size), and bends the picture inside it in towards the centre by `core_bend` (a share of the
## core), so the middle reads as a light-eating, refracting pull (a gravity well, a void, a black hole) even on a dark
## ground; `core_rim` gives its edge a thin glow of the palette at `color_at` (0 = none). dark 0 = off.

const SHADER := preload("res://fx/fx_distort.gdshader")
## the same shader drawn over the floor and the characters (no depth test): a dark core on a quad half sunk into the
## ground would otherwise be cut off by the floor from a high camera
static var _core_shader: Shader = null

@export_enum("ring", "heat", "cone") var shape: String = "ring"
@export_enum("camera", "ground") var facing: String = "camera"
@export var offset := Vector3(0, 1.0, 0)
@export var size := 2.0
@export var size_from := 0.2
@export var grow := 2.5
@export var thickness := 0.18
@export var height := 1.0
@export var length := 2.0
@export var direction := Vector3(1, 0, 0)
@export var strength := 0.6
@export var pop := 0.02
@export var decay := 1.6
@export var noise := 0.25
@export var noise_scale := 3.0
@export var scroll := 1.0
@export var chroma := 0.0
@export var rim := 0.0
@export var color_at := 0.8
@export var blur := 0.0
@export var depth_fade := 0.3
@export_range(0.0, 1.0) var dark := 0.0
@export_range(0.05, 1.0) var core := 0.6
@export_range(0.0, 1.0) var core_bend := 0.35
@export_range(0.0, 2.0) var core_rim := 0.5


func _init() -> void:
	life = 0.5
	priority = -3


func build(inst) -> Node3D:
	var root := Node3D.new()
	var m := ShaderMaterial.new()
	m.shader = SHADER if dark <= 0.0 or shape == "cone" else _core()
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("mode", ["ring", "heat", "cone"].find(shape))
	m.set_shader_parameter("noise_amt", clampf(noise, 0.0, 1.0))
	m.set_shader_parameter("noise_scale", noise_scale)
	m.set_shader_parameter("scroll", scroll)
	m.set_shader_parameter("chroma", chroma)
	m.set_shader_parameter("rim", rim * intensity * brightness)
	m.set_shader_parameter("color_at", color_at)
	m.set_shader_parameter("blur", blur)
	m.set_shader_parameter("depth_fade", depth_fade * float(inst.scale_mul))
	if dark > 0.0 and shape != "cone":  # left unset otherwise: layers without a core draw exactly as before
		m.set_shader_parameter("dark", dark)
		m.set_shader_parameter("core", core)
		m.set_shader_parameter("core_bend", core_bend)
		m.set_shader_parameter("core_rim", core_rim * intensity * brightness)
	m.render_priority = priority
	var mi := MeshInstance3D.new()
	mi.name = "Distort"
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	if shape == "cone":
		var cm := CylinderMesh.new()
		cm.top_radius = 0.0
		cm.bottom_radius = 1.0
		cm.height = 1.0
		cm.radial_segments = 32
		cm.rings = 1
		cm.cap_top = false
		cm.cap_bottom = false
		mi.mesh = cm
	root.add_child(mi)
	root.set_meta("mi", mi)
	return root


static func _core() -> Shader:
	if _core_shader == null:
		_core_shader = Shader.new()
		_core_shader.code = SHADER.code.replace("render_mode blend_mix,", "render_mode blend_mix, depth_test_disabled,")
	return _core_shader


## Strength over the layer's life: in over `pop`, then down with `decay`.
func envelope(t: float) -> float:
	var k := t / maxf(life, 0.001)
	return clampf(t / maxf(pop, 0.001), 0.0, 1.0) * (1.0 - ease_k(k, decay))


## Radius (metres, before the effect's scale) at local time `t`: rings and cones grow, heat stays.
func radius_at(t: float) -> float:
	if shape == "heat":
		return size
	return lerpf(size_from, size, ease_k(t / maxf(life, 0.001), grow))


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var mi: MeshInstance3D = node.get_meta("mi")
	var m := mi.material_override as ShaderMaterial
	var a := envelope(t)
	var r := radius_at(t) * sc
	var c := offset * sc
	m.set_shader_parameter("alpha_mul", a)
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("strength", strength)
	if shape == "cone":
		var d := direction.normalized() if direction.length() > 0.0001 else Vector3.RIGHT
		var l := length * sc * lerpf(0.6, 1.0, ease_k(t / maxf(life, 0.001), grow))
		# CylinderMesh runs along +Y from -0.5 (open end) to +0.5 (apex): put the apex on the anchor, open along d
		var y := -d
		var x := y.cross(Vector3.UP if absf(y.y) < 0.95 else Vector3.RIGHT).normalized()
		var z := x.cross(y).normalized()
		mi.transform = Transform3D(Basis(x * r, y * l, z * r), c + d * l * 0.5)
		m.set_shader_parameter("center", Vector3.ZERO)
		m.set_shader_parameter("radius_world", 1.0)
		return
	var half := r * (1.0 + thickness * 1.6) if shape == "ring" else r
	m.set_shader_parameter("ring_r", r / maxf(half, 0.0001))
	m.set_shader_parameter("ring_w", thickness * r / maxf(half, 0.0001))
	m.set_shader_parameter("center", c)
	m.set_shader_parameter("radius_world", half)
	var right: Vector3
	var up: Vector3
	if facing == "ground" and shape == "ring":
		right = Vector3.RIGHT
		up = Vector3.FORWARD
	else:
		var cb: Basis = node.global_transform.basis.inverse() * inst.camera.global_transform.basis
		right = cb.x.normalized()
		up = cb.y.normalized()
	var hu := half * (height if shape == "heat" else 1.0)
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var cc := c + (up * (hu - half) if shape == "heat" else Vector3.ZERO)
	var pts := [cc - right * half - up * hu, cc + right * half - up * hu, cc + right * half + up * hu,
		cc - right * half + up * hu]
	var uv := [Vector2(0, 1), Vector2(1, 1), Vector2(1, 0), Vector2(0, 0)]
	for k in [0, 1, 2, 0, 2, 3]:
		st.set_uv(uv[k])
		st.set_normal(right.cross(up).normalized())
		st.add_vertex(pts[k])
	mi.mesh = st.commit()
	mi.transform = Transform3D.IDENTITY
