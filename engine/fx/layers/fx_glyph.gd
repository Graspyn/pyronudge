extends "res://fx/layers/fx_layer.gd"
## Glyph circle (spec 92a, docs/anime-look.md): a magic circle that draws itself in round its ring (`draw_in`, share of
## the life, with a hot front), turns (`spin`, degrees per second), may carry a second ring inside it that turns the
## other way (`inner_texture` at `inner_scale`, `inner_spin`), pulses once when it closes (`pulse`) and erodes away with
## a hot edge over the last `fade_out` of its life. Textures are greyscale value ramps (lib_glyph_circle_a/b/c are made
## for this); the palette colours them between `ramp_lo` and `ramp_hi`, the brightest lines `glow` times brighter (they
## bloom in the anime pack). `backing` puts a dark disc of the element's deep colour under it (alpha), so it reads on a
## bright ground. Flat on the ground by default (XZ plane, `radius` m, at `offset`); `face` upright stands it up facing
## the camera's side, camera turns it to the camera; `tilt_deg`, `yaw_deg` turn it.

const SHADERS := {"mix": preload("res://fx/fx_glyph.gdshader"), "add": preload("res://fx/fx_glyph_add.gdshader")}

@export var texture := "lib_glyph_circle_a"
@export var radius := 1.4
@export var offset := Vector3(0, 0.03, 0)
@export var yaw_deg := 0.0
@export var tilt_deg := 0.0
@export_enum("none", "camera", "upright") var face: String = "none"
@export var spin := 30.0
@export_range(0.0, 1.0) var draw_in := 0.3
@export_range(0.0, 1.0) var fade_out := 0.35
@export_range(0.0, 1.0) var erode_noise := 0.6
@export var inner_texture := ""
@export var inner_scale := 0.6
@export var inner_spin := -60.0
@export var pulse := 0.12
@export var grow_from := 0.85
@export var glow := 0.8
@export_range(0.0, 1.0) var backing := 0.0


func _init() -> void:
	life = 1.2
	ramp_lo = 0.45
	ramp_hi = 1.0


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mi := MeshInstance3D.new()
	var q := PlaneMesh.new()
	q.size = Vector2(2, 2)
	mi.mesh = q
	var m := ShaderMaterial.new()
	m.shader = SHADERS["add" if additive else "mix"]
	m.set_shader_parameter("main_tex", inst.lib.tex(texture))
	if inner_texture != "":
		m.set_shader_parameter("inner_tex", inst.lib.tex(inner_texture))
		m.set_shader_parameter("inner_on", 1.0)
		m.set_shader_parameter("inner_scale", inner_scale)
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("glow", glow)
	m.set_shader_parameter("backing", backing)
	m.set_shader_parameter("erode_noise", erode_noise)
	m.render_priority = (1 if additive else 0) + priority
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.name = "Glyph"
	root.add_child(mi)
	return root


func on_ground() -> bool:
	return face == "none" and absf(tilt_deg) < 1.0


func update(inst, node: Node3D, t: float) -> void:
	var mi: MeshInstance3D = node.get_node("Glyph")
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var sc: float = inst.scale_mul
	var kin := clampf(k / maxf(draw_in, 0.001), 0.0, 1.0) if draw_in > 0.0 else 1.0
	var g := lerpf(grow_from, 1.0, ease_k(kin, 3.0))
	if pulse > 0.0 and draw_in > 0.0:
		var kp := clampf((k - draw_in) / 0.12, 0.0, 1.0)
		g *= 1.0 + pulse * sin(kp * PI) * (1.0 if k >= draw_in else 0.0)
	var b := Basis(Vector3.UP, deg_to_rad(yaw_deg)) * Basis(Vector3.RIGHT, deg_to_rad(tilt_deg))
	if face != "none" and inst.camera != null:
		var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
		var z := eye - offset
		if face == "upright":
			z.y = 0.0
		if z.length() > 0.001:
			z = z.normalized()
			var up := Vector3.UP if absf(z.dot(Vector3.UP)) < 0.98 else Vector3.BACK
			var x := up.cross(z).normalized()
			# the plane mesh lies in XZ facing +Y: turn +Y towards the eye
			b = Basis(x, z, x.cross(z)) * Basis(Vector3.UP, deg_to_rad(yaw_deg))
	mi.transform = Transform3D(b * Basis.from_scale(Vector3.ONE * radius * g * sc), offset * sc)
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("rot", deg_to_rad(spin) * t)
	m.set_shader_parameter("inner_rot", deg_to_rad(inner_spin) * t)
	m.set_shader_parameter("draw", ease_k(kin, 2.0) * 1.02 if draw_in > 0.0 else 1.02)
	var ko := clampf((k - (1.0 - fade_out)) / maxf(fade_out, 0.001), 0.0, 1.0) if fade_out > 0.0 else 0.0
	m.set_shader_parameter("erode", ko)
