extends "res://fx/layers/fx_layer.gd"
## Stylize (style packs): while the layer lives, the finished picture goes through one full-screen pass that gives a
## style pack its look: `pixel` blocks with an ordered dither (pixel art), a Kuwahara `paint` filter (painterly),
## posterized `levels`, ink `edges` (anime, dark fantasy), paper `grain` with a `boil`, and `scanlines` with `flicker`
## (holograms). It draws on a canvas layer over the 3D view, so it sees every layer of the effect, not only the opaque
## scene. Each part is off at 0, and the whole pass blends in over `fade_in` s and out over the last `fade_out` share
## of its life (`amount` at the peak). Off unless a graph has this layer.

const SHADER := preload("res://fx/fx_stylize.gdshader")

@export var amount := 1.0
@export var fade_in := 0.0
@export_range(0.0, 1.0) var fade_out := 0.0
@export var pixel := 0.0
@export var paint := 0.0
@export var levels := 0.0
@export var dither := 0.0
@export var edges := 0.0
@export var edge_threshold := 0.12
## the ink of `edges`: near black, or the palette's colour at `ink_at` with `ink_from_palette`
@export var ink_from_palette := false
@export var ink_at := 0.05
@export var grain := 0.0
@export var boil := 0.0
@export var scanlines := 0.0
@export var scan_px := 3.0
@export var scan_speed := 0.0
@export var scan_mask := 0.35
@export var flicker := 0.0
@export var tint := Vector3.ONE


func _init() -> void:
	life = 2.0


func build(inst) -> Node3D:
	var n := Node3D.new()
	var cl := CanvasLayer.new()
	cl.name = "Stylize"
	cl.layer = 1
	cl.visible = false
	var r := ColorRect.new()
	r.set_anchors_preset(Control.PRESET_FULL_RECT)
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var m := ShaderMaterial.new()
	m.shader = SHADER
	for k in ["pixel", "paint", "levels", "dither", "edges", "edge_threshold", "grain", "boil", "scanlines", "scan_px",
			"scan_speed", "scan_mask", "flicker", "tint"]:
		m.set_shader_parameter(k, get(k))
	var ink := Color(0.05, 0.04, 0.06)
	if ink_from_palette:
		var w: int = inst.ramp.get_width()
		ink = inst.ramp_image().get_pixelv(Vector2i(clampi(int(ink_at * w), 0, w - 1), 0))
	m.set_shader_parameter("ink", Vector3(ink.r, ink.g, ink.b))
	r.material = m
	cl.add_child(r)
	n.add_child(cl)
	n.set_meta("cl", cl)
	n.set_meta("m", m)
	# a canvas layer does not follow the visibility of the 3D node it hangs from: follow it by hand
	n.visibility_changed.connect(func() -> void: cl.visible = n.is_visible_in_tree() and float(n.get_meta("a", 0.0)) > 0.0)
	return n


func update(_inst, node: Node3D, t: float) -> void:
	var a := fade(t / maxf(life, 0.001), fade_in / maxf(life, 0.001), fade_out) * amount
	node.set_meta("a", a)
	var cl: CanvasLayer = node.get_meta("cl")
	cl.visible = node.is_visible_in_tree() and a > 0.0
	var m: ShaderMaterial = node.get_meta("m")
	m.set_shader_parameter("amount", a)
	m.set_shader_parameter("t", t)


func finish(_inst, node: Node3D) -> void:
	(node.get_meta("cl") as CanvasLayer).visible = false
