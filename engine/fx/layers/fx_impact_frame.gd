extends "res://fx/layers/fx_layer.gd"
## Impact frame tools (work package 80b), all off unless a graph has this layer:
## - `style`: none, burst (the realistic hit: light added over the frame, brightest at the anchor's point on screen and
##   falling off over `falloff` of the frame's height, in white or the palette colour (`tint_from_palette`), then the
##   edges darken by `vignette` for `vignette_time` s), flash (the whole frame washes towards white or the palette
##   colour at `color_at`, `tint_from_palette`: a stylized flash frame),
##   invert (the scene inverted), ink (the scene cut into two tones at `threshold`, `flip` swaps them; `ink_from_palette`
##   takes the light tone from the palette), chroma (the colour channels pulled apart around the anchor's point on
##   screen; `max_px` caps the split in pixels: about 1 for a realistic effect, 0 = no cap for the strong stylized
##   split). The frame shows for `frames` frames at 30 fps from the layer's start (1 to 3 reads as a hit), at
##   `strength`; chroma fades out over the layer's life instead.
## - hit-stop: for `hitstop` s on screen from the layer's start the effect's clock (and with it the characters) runs
##   at `hitstop_speed` (0.05: almost frozen, 0: frozen). 0.1 = three frames at 30 fps. Played effects and
##   frame-stepped captures hold; a seek to a time shows that time, so held frames and clip strips do not change.
##   (Before spec 93c `hitstop` counted effect time, so 0.1 at speed 0.05 held for 2 s on screen.)

const SHADER := preload("res://fx/fx_impact_frame.gdshader")
const SHADER_ADD := preload("res://fx/fx_impact_add.gdshader")
const SHADER_VIGNETTE := preload("res://fx/fx_impact_vignette.gdshader")
const FPS := 30.0

@export_enum("none", "burst", "flash", "invert", "ink", "chroma") var style: String = "flash"
@export_range(1, 6) var frames := 2
@export var strength := 1.0
@export var color_at := 0.95
@export var tint_from_palette := false
@export var threshold := 0.25
@export var flip := false
@export var ink_from_palette := false
@export var offset := Vector3(0, 1.0, 0)
@export var falloff := 0.35
@export var vignette := 0.45
@export var vignette_time := 0.25
@export var max_px := 0.0
@export var hitstop := 0.0
@export_range(0.0, 1.0) var hitstop_speed := 0.05


func _init() -> void:
	life = 0.2


## The hit-stop hold (fx_instance.gd): `hitstop` s on screen at `hitstop_speed`.
func hitstop_hold() -> Vector2:
	return Vector2(hitstop, hitstop_speed) if hitstop > 0.0 else Vector2.ZERO


func build(inst) -> Node3D:
	var root := Node3D.new()
	if style == "none":
		return root
	if style == "burst":
		var pal := _palette(inst) if tint_from_palette else Color.WHITE
		var b := ShaderMaterial.new()
		b.shader = SHADER_ADD
		b.set_shader_parameter("tint", Vector3(pal.r, pal.g, pal.b))
		b.set_shader_parameter("strength", strength)
		b.set_shader_parameter("falloff", falloff)
		b.render_priority = 100
		root.set_meta("mi", _quad(root, "Burst", b))
		if vignette > 0.0:
			var v := ShaderMaterial.new()
			v.shader = SHADER_VIGNETTE
			v.set_shader_parameter("amount", vignette)
			v.render_priority = 99
			root.set_meta("vig", _quad(root, "Vignette", v))
		return root
	var m := ShaderMaterial.new()
	m.shader = SHADER
	m.set_shader_parameter("style", ["flash", "invert", "ink", "chroma"].find(style))
	m.set_shader_parameter("strength", strength)
	m.set_shader_parameter("threshold", threshold)
	m.set_shader_parameter("flip", 1.0 if flip else 0.0)
	m.set_shader_parameter("max_px", max_px)
	var pal: Color = _palette(inst) if tint_from_palette or ink_from_palette else Color.WHITE
	m.set_shader_parameter("tint", Vector3(pal.r, pal.g, pal.b) if tint_from_palette else Vector3.ONE)
	m.set_shader_parameter("ink_light", Vector3(pal.r, pal.g, pal.b) if ink_from_palette else Vector3.ONE)
	# flash over everything; the screen-reading styles under the effect's layers (they read the opaque scene only)
	m.render_priority = 100 if style == "flash" else -4
	root.set_meta("mi", _quad(root, "Frame", m))
	return root


func _palette(inst) -> Color:
	var w: int = inst.ramp.get_width()
	return inst.ramp_image().get_pixelv(Vector2i(clampi(int(color_at * w), 0, w - 1), 0))


static func _quad(root: Node3D, node_name: String, m: Material) -> MeshInstance3D:
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	var mi := MeshInstance3D.new()
	mi.name = node_name
	mi.mesh = q
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	mi.ignore_occlusion_culling = true
	root.add_child(mi)
	return mi


## How strongly the frame shows at local time `t`: full for `frames` frames, chroma fades over the layer's life.
func amount(t: float) -> float:
	if t < 0.0:
		return 0.0
	if style == "chroma":
		return clampf(1.0 - t / maxf(life, 0.001), 0.0, 1.0)
	var p := played(t)
	if style == "burst":  # full on the first frame, then down over the others
		var n := frames / FPS
		return 0.0 if p >= n else 1.0 - 0.6 * clampf(p * FPS, 0.0, float(frames)) / maxf(frames, 1)
	return 1.0 if p < frames / FPS else 0.0


## Seconds on screen since the layer's start at effect time `t`: this layer's own hit-stop holds the effect's clock
## for `hitstop` s on screen, so `frames` counts shown frames and the frame does not stay up for the whole hold.
func played(t: float) -> float:
	if hitstop <= 0.0:
		return t
	var sp := maxf(hitstop_speed, 0.001)  # a full freeze creeps on (fx_instance.gd MIN_HOLD_SPEED)
	var span := hitstop * sp  # effect time the hold covers
	if t < span:
		return t / sp
	return hitstop + (t - span)


## The vignette after a burst: up and back down over `vignette_time` s from the end of the burst's frames (keep the
## layer's `life` at least that long).
func vignette_amount(t: float) -> float:
	var k := (played(t) - frames / FPS) / maxf(vignette_time, 0.001)
	if k < 0.0 or k > 1.0:
		return 0.0
	return sin(k * PI)


func update(inst, node: Node3D, t: float) -> void:
	if not node.has_meta("mi"):
		return
	var mi: MeshInstance3D = node.get_meta("mi")
	var a := amount(t)
	mi.visible = a > 0.0
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("alpha_mul", a)
	if style in ["chroma", "burst"]:
		var cam: Camera3D = inst.camera
		var p := node.global_transform * (offset * float(inst.scale_mul))
		var c := Vector2(0.5, 0.5)
		var vs := Vector2(cam.get_viewport().get_visible_rect().size)
		if not cam.is_position_behind(p):
			c = cam.unproject_position(p) / vs
		m.set_shader_parameter("center", c)
		m.set_shader_parameter("aspect", vs.x / maxf(vs.y, 1.0))
		if node.has_meta("vig"):
			var vm: MeshInstance3D = node.get_meta("vig")
			var va := vignette_amount(t)
			vm.visible = va > 0.0
			var vmat := vm.material_override as ShaderMaterial
			vmat.set_shader_parameter("alpha_mul", va)
			vmat.set_shader_parameter("center", c)
			vmat.set_shader_parameter("aspect", vs.x / maxf(vs.y, 1.0))
