extends "res://fx/layers/fx_layer.gd"
## Impact light: a short omni light in the effect's hot colour that lights the ground and the
## character (the cheapest big jump in "it really hit" feel). Pops in 1 frame, decays with ease-out.
## Effect lights (format 0.2, work package 33): `kind` spot aims along `aim` (in the layer's frame) with a cone of
## `spot_angle` degrees; `color` (hex) replaces the ramp colour; intensity over time: rises over `pop` s, holds
## for `hold` s, falls with ease power `decay`; `flicker` > 0 adds a repeatable crackle (lightning). The light follows
## the layer's anchor like every layer. `shadows`: the light casts shadows where the renderer can draw them, which is
## the Forward+ capture. The Compatibility renderer (the web player and the GL captures) leaves them out: in Godot 4.7.2
## a shadowed omni or spot light there breaks the textures and parameters of the transparent effect layers drawn after
## it (flares turn into squares), and costs about 3.3 times as much (docs/realistic-part-2a.md, effect lights).
## FX_COMPAT_SHADOWS=1 turns them on in native Compatibility runs to look at it. The web player draws at most 4 lights
## per effect (fx_instance.gd). Every default keeps the light of format 0.1 exactly.

@export var offset := Vector3(0, 0.8, 0)
@export var energy := 3.0
@export var light_range := 3.5
@export var color_at := 0.8  ## where on the ramp the light colour is sampled
@export_enum("omni", "spot") var kind: String = "omni"
@export var color := ""  ## hex colour, e.g. "ffc070"; empty = the palette ramp at `color_at`
@export var aim := Vector3.DOWN
@export_range(1.0, 89.0) var spot_angle := 40.0
@export var pop := 0.02
@export var hold := 0.0
@export var decay := 0.45
@export var flicker := 0.0
@export var flicker_rate := 24.0
@export var shadows := false
## Finishing (spec 93c): true lights only the characters and props (render layer 1), not the ground or the effect: a
## rim and fill on the struck character without a pool of light on the floor (the toon looks).
@export var only_characters := false
## Finishing (spec 93c): true puts the light at its anchor plus `offset` (where the anchor is at the layer's start, or
## every frame with `anchor_follow` continuous, which poses the stage each frame and costs about 0.3 ms). False, as
## every light before: the light sits at `offset` from the effect's origin whatever its anchor (docs/finishing.md,
## "Anchored lights").
@export var follow := false

## Compatibility renderer only (the web player and the GL captures): a light with shadows is not lit with the others in
## the base pass but in a pass of its own, tonemapped and added on top, which lights the floor 8 % more than the same
## light without shadows on the realistic stage (docs/realistic-part-2a.md, effect lights). Its energy is scaled by
## this, measured so a lit floor pixel gets the same light with and without shadows.
const COMPAT_SHADOW_ENERGY := 0.9


func build(inst) -> Node3D:
	var l: Light3D
	if kind == "spot":
		var s := SpotLight3D.new()
		s.spot_range = light_range * float(inst.scale_mul)
		s.spot_angle = spot_angle
		s.spot_attenuation = 1.2
		l = s
	else:
		var o := OmniLight3D.new()
		o.omni_range = light_range * float(inst.scale_mul)
		o.omni_attenuation = 1.2
		l = o
	if color != "" and Color.html_is_valid(color):
		l.light_color = Color.html(color)
	else:
		var img: Image = inst.ramp_image()
		l.light_color = img.get_pixel(int(clampf(color_at, 0.0, 1.0) * (img.get_width() - 1)), 0)
	l.shadow_enabled = shadows and not inst.web_preview and (not _compat() or OS.get_environment("FX_COMPAT_SHADOWS") == "1")
	l.set_meta("energy_mul", COMPAT_SHADOW_ENERGY if l.shadow_enabled and _compat() else 1.0)
	l.light_energy = 0.0
	if only_characters:
		l.light_cull_mask = 1
	return l


static func _compat() -> bool:
	return RenderingServer.get_current_rendering_method() == "gl_compatibility" or OS.has_feature("web")


func update(inst, node: Node3D, t: float) -> void:
	var k := t / life
	if hold != 0.0:
		k = clampf((t - hold) / maxf(life - hold, 0.001), 0.0, 1.0)
	var l := node as Light3D
	if follow and inst._anchored.has(self):
		# the instance placed the node at the anchor's frame just before this (fx_instance.gd _place): offset from there
		l.position = l.transform * (offset * float(inst.scale_mul))
	else:
		l.position = offset * float(inst.scale_mul)
	if kind == "spot" and aim.length() > 0.0001:
		var d := aim.normalized()
		l.basis = Basis.looking_at(d, Vector3.UP if absf(d.y) < 0.99 else Vector3.FORWARD)
	var e := energy * (1.0 - ease_k(k, decay)) * clampf(t / pop, 0.0, 1.0) if pop > 0.0 else energy * (1.0 - ease_k(k, decay))
	if flicker > 0.0:
		var i := int(t * flicker_rate)
		var r := float(hash(i * 7919 + 13) % 1000) / 1000.0
		e *= 1.0 - flicker * r
	l.light_energy = e * float(l.get_meta("energy_mul", 1.0))
