extends "res://fx/layers/fx_layer.gd"
## Camera-facing or ground-lying textured quads: flashes, glows, impact stars, flipbooks, rings, decals,
## puffs, motifs. Copies are scattered (spread / on_ring), fly (outward, velocity + gravity), pop in
## (overshoot), pick a random texture from `textures` and start `copy_delay` apart (trails).

enum Mode { BILLBOARD, GROUND }

@export var textures := PackedStringArray(["glow"])
@export var mode := Mode.BILLBOARD
@export var grid := Vector2i(1, 1)
@export var frames := 1
@export var count := 1
@export var offset := Vector3.ZERO
@export var move_to := Vector3.ZERO
@export var move_ease := 1.0
@export var spread := 0.0
@export var on_ring := false
@export var outward := 0.0
@export var rise := 0.0
@export var up_speed := 0.0  ## ballistic: initial upward speed per copy (random 0.5..1x)
@export var gravity := 0.0
@export var size_from := 1.0
@export var size_to := 1.0
@export var size_ease := 2.0
@export var pop := 0.0
@export var size_jitter := 0.0
@export var heat_jitter := 0.0
@export var fade_in := 0.0
@export var fade_out := 0.5
@export var erosion_from := 0.0
@export var erosion_to := 0.0
@export var erosion_ease := 1.0
@export var noise_amount := 0.0
@export var noise_scale := 1.0
@export var random_spin := true
@export var spin_speed := 0.0
@export var copy_delay := 0.0
@export var orbit := 0.0  ## rad/s: copies circle around `offset` (stun stars, aura motes)
@export var bob := 0.0  ## vertical sine wobble amplitude
@export var delay_jitter := 0.0
@export var spin_deg := 0.0  ## fixed extra rotation of every copy (billboard)
@export var mirror := false  ## billboard mirrored on screen
@export var sweep := false  ## head/tail reveal over life (painted strokes); polar = by angle around the quad centre
@export var polar := false
@export var polar_start := 0.0
@export var polar_span := 1.0
@export var polar_flip := false
@export var sweep_in := 0.3
@export var sweep_tail := 0.6
@export var shrink_at := 1.0  ## v19: < 1 = from this point of its life the copy shrinks to nothing (how chunky smoke dies)
@export var fb_rate := 18.0  ## v19: flipbooks play stepped at this many frames per second (hand-drawn look); 0 = smooth
## Simulated flipbooks (`lib_sim_*` with a `<texture>_mv` sheet): > 0 plays them smooth, blending frames along the baked
## motion (1 = as measured); fb_rate is then ignored. 0 = as before; without the motion sheet it stays off.
@export_range(0.0, 2.0) var motion := 0.0


func build(inst) -> Node3D:
	var root := Node3D.new()
	var rng: RandomNumberGenerator = inst.rng
	for i in count:
		var mi := MeshInstance3D.new()
		var q := QuadMesh.new()
		q.size = Vector2.ONE
		mi.mesh = q
		var tex_name: String = pick(rng, textures)
		var tex: Texture2D = inst.lib.tex(tex_name)
		var mat := make_material(inst, tex)
		if tex_name.begins_with("lib_cel_"):  # the cel sheets came after the 115 captures: no edge seam in any pack
			mat.set_shader_parameter("cell_clamp", true)
		if motion > 0.0 and frames > 1 and inst.lib.has_tex(tex_name + "_mv"):
			mat.set_shader_parameter("mv_tex", inst.lib.tex(tex_name + "_mv"))
			mat.set_shader_parameter("motion", motion)
			mi.set_meta("smooth", true)
		var hj := rng.randf_range(-heat_jitter, heat_jitter)
		mat.set_shader_parameter("ramp_lo", clampf(ramp_lo + hj, 0.0, 1.0))
		mat.set_shader_parameter("ramp_hi", clampf(ramp_hi + hj, 0.0, 1.0))
		mat.set_shader_parameter("grid", Vector2(grid))
		mat.set_shader_parameter("billboard", mode == Mode.BILLBOARD)
		mat.set_shader_parameter("noise_amount", noise_amount)
		mat.set_shader_parameter("noise_scale", Vector2.ONE * noise_scale)
		mat.set_shader_parameter("noise_scroll", Vector2(rng.randf(), rng.randf()))
		if sweep:
			mat.set_shader_parameter("sweep_tail", sweep_tail)
			mat.set_shader_parameter("polar_sweep", 1.0 if polar else 0.0)
			mat.set_shader_parameter("polar_start", polar_start)
			mat.set_shader_parameter("polar_span", polar_span)
			mat.set_shader_parameter("polar_flip", 1.0 if polar_flip else 0.0)
		mat.set_shader_parameter("mirror", mirror)
		mat.set_shader_parameter("edge_fade", 1.0)
		mi.material_override = mat
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var dir := Vector3.ZERO
		var pos := offset
		if count > 1 or spread > 0.0:
			var a: float = TAU * ((float(i) + rng.randf_range(-0.2, 0.2)) / count if on_ring else rng.randf())
			var rr: float = spread if on_ring else spread * sqrt(rng.randf())
			dir = Vector3(cos(a), 0.0, sin(a))
			pos += dir * rr
		mi.set_meta("pos", pos)
		mi.set_meta("dir", dir)
		mi.set_meta("up", up_speed * rng.randf_range(0.5, 1.0))
		mi.set_meta("spin", (rng.randf() * TAU if random_spin else 0.0) + deg_to_rad(spin_deg))
		mi.set_meta("spin_dir", 1.0 if rng.randf() < 0.5 else -1.0)
		mi.set_meta("size", 1.0 + rng.randf_range(-size_jitter, size_jitter))
		mi.set_meta("delay", copy_delay * i + rng.randf() * delay_jitter)
		root.add_child(mi)
	return root


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	for mi: MeshInstance3D in node.get_children():
		var lt: float = t - float(mi.get_meta("delay"))
		var k: float = lt / life
		if lt < 0.0 or k > 1.0:
			mi.visible = false
			continue
		mi.visible = true
		var e: float = ease_back(k / maxf(0.001, 1.0), pop) if pop > 0.0 else ease_k(k, size_ease)
		var s: float = lerpf(size_from, size_to, e) * float(mi.get_meta("size")) * sc
		if shrink_at < 1.0 and k > shrink_at:
			var q: float = (k - shrink_at) / (1.0 - shrink_at)
			s *= 1.0 - q * q
		var base: Vector3 = mi.get_meta("pos")
		if orbit != 0.0:
			base = offset + (base - offset).rotated(Vector3.UP, orbit * lt)
		var p: Vector3 = base + move_to * ease_k(k, move_ease)
		if bob != 0.0:
			p.y += sin(lt * 7.0 + float(mi.get_meta("spin")) * 3.0) * bob
		p += (mi.get_meta("dir") as Vector3) * outward * ease_k(k, 2.0) + Vector3.UP * rise * k
		if gravity != 0.0 or up_speed != 0.0:
			p.y += float(mi.get_meta("up")) * lt - 0.5 * gravity * lt * lt
		p *= sc
		var spin: float = float(mi.get_meta("spin")) + spin_speed * lt * float(mi.get_meta("spin_dir"))
		if mode == Mode.GROUND:
			mi.transform = Transform3D(Basis(Vector3.UP, spin) * Basis(Vector3.RIGHT, -PI / 2) * Basis.from_scale(Vector3(s, s, s)), p + Vector3.UP * 0.05)
		else:
			mi.transform = Transform3D(Basis.from_scale(Vector3(s, s, s)), p)
		var m := mi.material_override as ShaderMaterial
		m.set_shader_parameter("spin", spin)
		var fk: float = k
		if frames > 1 and fb_rate > 0.0 and not mi.has_meta("smooth"):
			fk = floorf(lt * fb_rate) / fb_rate / life
			m.set_shader_parameter("frame", roundf(fk * (frames - 1)))
		else:
			m.set_shader_parameter("frame", k * (frames - 1))
		m.set_shader_parameter("fx_time", lt)
		m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
		m.set_shader_parameter("erosion", lerpf(erosion_from, erosion_to, ease_k(k, erosion_ease)))
		if sweep:
			m.set_shader_parameter("sweep_head", ease_k(clampf(k / sweep_in, 0.0, 1.0), 2.0) * 1.05)
			m.set_shader_parameter("sweep_from", lerpf(-sweep_tail, 1.0, ease_k(clampf((k - sweep_in) / (1.0 - sweep_in), 0.0, 1.0), 0.6)))
