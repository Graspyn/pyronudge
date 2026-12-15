extends Node3D
## Look test (work package 32, step 1, question 4): a spinning blue lightning strike built from what the renderer
## offers, to hold next to the reference video. Everything is made in code here; nothing comes from the engine's
## layer types. Time runs at a fixed 30 frames per second (run with --fixed-fps 30), so every run gives the same
## pictures whatever the render speed.
## usage: godot --path engine/lab/realistic --rendering-method <m> --fixed-fps 30 res://look.tscn -- out=<dir>
##        [times=0.5,1.0,1.4,2.0,2.8]
## writes <out>/look_<renderer>_t<time>.png at 1280 x 720.
##
## Timeline (seconds): 0-0.9 spin (swirl arcs grow, small ring bolts crackle); 0.9 burst (flash, horizontal streak,
## radial bolts, 6 000 sparks, light peak); 1.2-2.6 lightning crawls on the floor and a long bolt crosses the
## figure; embers hang in the air from the burst on.

const U := preload("res://lab_util.gd")
const W := 1280
const H := 720
const FPS := 30.0
const BURST := 0.9
const BLUE := Color(0.2, 0.5, 1.0)
const CORE := Color(0.6, 0.82, 1.0)

var t := 0.0
var frame := 0
var times: PackedFloat32Array = [0.5, 1.0, 1.4, 2.0, 2.8]
var out_dir := "user://look"
var renderer := ""
var cam: Camera3D
var env: Environment
var eye := Vector3(0.3, 2.0, 6.6)
var centre := Vector3(0.35, 1.15, 0.2)
var tip := Vector3.ZERO

var swirl_core: ImmediateMesh
var swirl_soft: ImmediateMesh
var ring_core: ImmediateMesh
var ring_halo: ImmediateMesh
var burst_core: ImmediateMesh
var burst_halo: ImmediateMesh
var floor_core: ImmediateMesh
var floor_halo: ImmediateMesh
var cross_core: ImmediateMesh
var cross_halo: ImmediateMesh
var flash: MeshInstance3D
var streak: MeshInstance3D
var flash_mat: ShaderMaterial
var streak_mat: ShaderMaterial
var key: OmniLight3D
var floor_light: OmniLight3D
var sparks: GPUParticles3D
var embers: GPUParticles3D


func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		var kv := a.split("=", true, 1)
		if kv[0] == "out":
			out_dir = kv[1]
		elif kv[0] == "times":
			times = PackedFloat32Array(Array(kv[1].split(",")).map(func(s): return float(s)))
	DirAccess.make_dir_recursive_absolute(out_dir)
	get_window().size = Vector2i(W, H)
	renderer = RenderingServer.get_current_rendering_method()
	_build()
	print("LOOK start renderer=%s adapter=%s" % [renderer, RenderingServer.get_video_adapter_name()])


func _build() -> void:
	var we := WorldEnvironment.new()
	env = Environment.new()
	we.environment = env
	add_child(we)
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.012, 0.014, 0.022)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.25, 0.32, 0.5)
	env.ambient_light_energy = 0.25
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.tonemap_exposure = 1.0
	env.glow_enabled = true
	env.glow_intensity = 0.6
	env.glow_strength = 1.0
	env.glow_bloom = 0.02
	env.glow_hdr_threshold = 1.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	for i in 7:
		env.set_glow_level(i, [0.0, 1.0, 0.9, 0.7, 0.5, 0.3, 0.0][i])
	if renderer == "forward_plus":
		# features only Forward+ has: haze that catches the lights, floor reflections
		env.volumetric_fog_enabled = true
		env.volumetric_fog_density = 0.0025
		env.volumetric_fog_albedo = Color(0.7, 0.8, 1.0)
		env.volumetric_fog_temporal_reprojection_enabled = false
		env.ssr_enabled = OS.get_environment("LOOK_SSR") != "0"
		env.ssr_max_steps = 48
	cam = U.stage(self, eye, Vector3(0.2, 0.95, 0), 42.0, 0.5)
	# distance fog in the background colour hides the floor's far edge (the reference has no horizon)
	env.fog_enabled = true
	env.fog_light_color = env.background_color
	env.fog_density = 0.12
	env.fog_sky_affect = 0.0
	var fill := DirectionalLight3D.new()
	fill.light_energy = 0.25
	fill.light_color = Color(0.7, 0.78, 1.0)
	fill.rotation_degrees = Vector3(-40, -25, 0)
	add_child(fill)
	tip = U.mannequin(self)

	key = OmniLight3D.new()
	key.light_color = Color(0.35, 0.6, 1.0)
	key.omni_range = 30.0
	key.shadow_enabled = true
	key.position = centre + Vector3(0, 0.3, 0.6)
	key.light_volumetric_fog_energy = 0.12
	key.light_specular = 0.15
	add_child(key)
	floor_light = OmniLight3D.new()
	floor_light.light_color = Color(0.3, 0.55, 1.0)
	floor_light.omni_range = 25.0
	floor_light.shadow_enabled = true
	floor_light.position = Vector3(0, 0.6, 0.8)
	floor_light.light_volumetric_fog_energy = 0.12
	floor_light.light_specular = 0.1
	add_child(floor_light)

	swirl_core = U.immediate(self, U.strip_material(CORE, 5.0, 3.0))
	swirl_soft = U.immediate(self, U.strip_material(BLUE, 1.2, 2.0))
	ring_core = U.immediate(self, U.strip_material(CORE, 6.0, 5.0))
	ring_halo = U.immediate(self, U.strip_material(BLUE, 0.7, 3.0))
	burst_core = U.immediate(self, U.strip_material(CORE, 7.0, 5.0))
	burst_halo = U.immediate(self, U.strip_material(BLUE, 0.9, 3.0))
	floor_core = U.immediate(self, U.strip_material(CORE, 6.0, 5.0))
	floor_halo = U.immediate(self, U.strip_material(BLUE, 1.6, 3.0))
	cross_core = U.immediate(self, U.strip_material(CORE, 6.0, 5.0))
	cross_halo = U.immediate(self, U.strip_material(BLUE, 0.9, 3.0))

	flash_mat = U.strip_material(Color(0.45, 0.7, 1.0), 0.0, 7.0, true)
	var q := QuadMesh.new()
	q.size = Vector2(6.0, 6.0)
	flash_mat.set_shader_parameter("soft", 1.5)
	flash = U.mesh_node(self, q, flash_mat, centre)
	flash.look_at(eye, Vector3.UP, true)
	streak_mat = U.strip_material(Color(0.35, 0.6, 1.0), 0.0, 6.0)
	var sq := QuadMesh.new()
	sq.size = Vector2(16, 0.35)
	var streak_node := Node3D.new()
	add_child(streak_node)
	streak_node.position = centre
	streak_node.look_at(eye, Vector3.UP, true)
	streak = U.mesh_node(streak_node, sq, streak_mat)
	# QuadMesh UV.y runs along the short side: the gaussian across it makes a thin horizontal line
	for m in [flash, streak]:
		m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

	var floor_box := GPUParticlesCollisionBox3D.new()
	floor_box.size = Vector3(40, 2, 40)
	floor_box.position = Vector3(0, -1, 0)
	add_child(floor_box)
	sparks = _particles(6000, 3.5, _spark_process(), _spark_mesh(Vector2(0.025, 0.07), 3.0))
	embers = _particles(2500, 4.0, _ember_process(), _spark_mesh(Vector2(0.035, 0.035), 2.5, true))
	embers.position = Vector3(0, 1.6, 0)
	sparks.position = centre


func _spark_mesh(size: Vector2, energy: float, dot := false) -> ArrayMesh:
	# two crossed cards along +Y, so a spark stretched along its velocity shows from any side
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for axis in [Vector3.RIGHT, Vector3.BACK]:
		var s: Vector3 = axis * size.x * 0.5
		var h := Vector3.UP * size.y * 0.5
		var c := [-s - h, s - h, s + h, -s + h]
		var uv := [Vector2(0, 0), Vector2(0, 1), Vector2(1, 1), Vector2(1, 0)]
		for k in [0, 1, 2, 0, 2, 3]:
			st.set_color(Color(1, 1, 1, 1))
			st.set_uv(uv[k])
			st.add_vertex(c[k])
	var m := st.commit()
	m.surface_set_material(0, U.strip_material(CORE, energy, 4.0, dot))
	return m


func _spark_process() -> ParticleProcessMaterial:
	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.25
	pm.direction = Vector3(0, 0.6, 0.4)
	pm.spread = 105.0
	pm.initial_velocity_min = 3.0
	pm.initial_velocity_max = 13.0
	pm.damping_min = 2.0
	pm.damping_max = 5.0
	pm.gravity = Vector3(0, -4.0, 0)
	pm.particle_flag_align_y = true
	pm.scale_min = 0.6
	pm.scale_max = 1.4
	pm.collision_mode = ParticleProcessMaterial.COLLISION_RIGID
	pm.collision_bounce = 0.15
	pm.collision_friction = 0.9
	var g := Gradient.new()
	g.set_color(0, Color(1, 1, 1, 1))
	g.set_color(1, Color(0.6, 0.8, 1, 0))
	g.add_point(0.35, Color(0.7, 0.85, 1, 0.45))
	var gt := GradientTexture1D.new()
	gt.gradient = g
	pm.color_ramp = gt
	return pm


func _ember_process() -> ParticleProcessMaterial:
	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	pm.emission_box_extents = Vector3(4.5, 1.4, 2.0)
	pm.direction = Vector3.UP
	pm.spread = 180.0
	pm.initial_velocity_min = 0.1
	pm.initial_velocity_max = 0.9
	pm.damping_min = 0.3
	pm.damping_max = 0.8
	pm.gravity = Vector3(0, -0.35, 0)
	pm.collision_mode = ParticleProcessMaterial.COLLISION_RIGID
	pm.collision_bounce = 0.0
	pm.collision_friction = 1.0
	var g := Gradient.new()
	g.set_color(0, Color(1, 1, 1, 1))
	g.set_color(1, Color(0.6, 0.8, 1, 0))
	var gt := GradientTexture1D.new()
	gt.gradient = g
	pm.color_ramp = gt
	return pm


func _particles(n: int, life: float, pm: ParticleProcessMaterial, mesh: Mesh) -> GPUParticles3D:
	var p := GPUParticles3D.new()
	p.amount = n
	p.lifetime = life
	p.one_shot = true
	p.explosiveness = 0.95
	p.emitting = false
	p.process_material = pm
	p.draw_pass_1 = mesh
	p.use_fixed_seed = true
	p.seed = 7
	p.collision_base_size = 0.03
	p.visibility_aabb = AABB(Vector3(-20, -5, -20), Vector3(40, 20, 40))
	p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(p)
	return p



func _process(_delta: float) -> void:
	t = frame / FPS
	_animate()
	frame += 1


func _ease_out(x: float) -> float:
	return 1.0 - pow(1.0 - clampf(x, 0.0, 1.0), 3.0)


## a value that is 1 inside [a, b] with soft edges of width e, else 0
func _window(a: float, b: float, e: float) -> float:
	return clampf((t - a) / e, 0.0, 1.0) * clampf((b - t) / e, 0.0, 1.0)


func _animate() -> void:
	var flick := int(t / 0.05)
	var rng := RandomNumberGenerator.new()
	# swirl: three tilted arcs whose heads run around the figure, growing until the burst, fading after it
	var swirl_a := _window(0.05, 1.6, 0.25)
	var tilt := Basis(Vector3.RIGHT, deg_to_rad(-14)) * Basis(Vector3.BACK, deg_to_rad(9))
	swirl_core.clear_surfaces()
	swirl_soft.clear_surfaces()
	if swirl_a > 0.0:
		for pair in [[swirl_core, 1.0], [swirl_soft, 4.0]]:
			var im: ImmediateMesh = pair[0]
			im.surface_begin(Mesh.PRIMITIVE_TRIANGLES)
			for k in 3:
				var r := 1.6 + 0.35 * k + 0.6 * _ease_out((t - BURST) / 0.5) * float(t > BURST)
				var head := t * 9.0 + k * 0.7
				var span := lerpf(1.2, 4.2, _ease_out(t / BURST))
				var pts := PackedVector3Array()
				var w := PackedFloat32Array()
				var al := PackedFloat32Array()
				for j in 64:
					var u := j / 63.0
					var a := head - (1.0 - u) * span
					pts.append(centre + tilt * Vector3(cos(a) * r * 1.25, -0.25, sin(a) * r))
					w.append((0.1 + 0.6 * u) * pair[1] * (1.0 - 0.25 * k))
					al.append(u * u * swirl_a)
				U.add_strip(im, pts, w, al, eye, tilt * Vector3.UP)
			im.surface_end()
	# ring bolts on the floor around the figure during the spin
	var ring_a := _window(0.0, 1.1, 0.15)
	var ring := []
	if ring_a > 0.0:
		rng.seed = 1000 + flick
		for i in 10:
			var a0 := TAU * i / 10.0 + rng.randf_range(-0.2, 0.2)
			var p0 := Vector3(cos(a0) * 2.6, 0.05 + rng.randf() * 0.9, sin(a0) * 2.2)
			var p1 := p0 + Vector3(rng.randf_range(-0.5, 0.5), rng.randf_range(-0.3, 0.6), rng.randf_range(-0.4, 0.4))
			ring.append_array(U.branching_bolt(p0, p1, rng, 1, 0.35))
	U.draw_bolts(ring_core, ring_halo, ring, eye, 0.02, ring_a)
	# burst: radial bolts, flash, streak, key light, sparks
	var since := t - BURST
	var burst_a := clampf(1.0 - since / 0.55, 0.0, 1.0) if since >= 0.0 else 0.0
	var bolts := []
	if burst_a > 0.0:
		rng.seed = 2000 + flick
		for i in 9:
			var dir := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.25, 0.4), rng.randf_range(-0.6, 0.6)).normalized()
			bolts.append_array(U.branching_bolt(centre, centre + dir * rng.randf_range(2.0, 4.5), rng, 3, 0.25))
	U.draw_bolts(burst_core, burst_halo, bolts, eye, 0.03, burst_a)
	var pre := clampf((t - 0.6) / 0.3, 0.0, 1.0)
	var flash_e := 0.0
	if since < 0.0:
		flash_e = 0.8 * pre
	else:
		flash_e = 3.5 * exp(-since * 5.0)
	flash_mat.set_shader_parameter("energy", flash_e)
	streak_mat.set_shader_parameter("energy", 3.0 * exp(-maxf(since, 0.0) * 5.0) * float(since >= -0.05))
	key.light_energy = 1.0 + 8.0 * exp(-maxf(since, 0.0) * 3.0) * float(since >= 0.0) + 2.0 * pre
	if since >= 0.0 and not sparks.emitting and frame == int(BURST * FPS):
		sparks.restart()
		embers.restart()
	# floor lightning crawling out from the feet, and a long bolt across the figure
	var floor_a := _window(1.15, 2.7, 0.2)
	var fb := []
	if floor_a > 0.0:
		rng.seed = 3000 + flick
		var reach := 1.2 + 3.5 * _ease_out((t - 1.15) / 0.8)
		for i in 9:
			var a0 := TAU * i / 9.0 + rng.randf_range(-0.25, 0.25)
			var out := Vector3(cos(a0) * 1.4, 0.0, sin(a0) * 0.8)
			var p0 := Vector3(0.1, 0.015, 0.0) + out * 0.35
			var p1 := p0 + out * reach
			fb.append_array(U.branching_bolt(p0, p1, rng, 3, 0.3, Vector3.UP))
	U.draw_bolts(floor_core, floor_halo, fb, eye, 0.06, floor_a, Vector3.UP)
	floor_light.light_energy = 9.0 * floor_a * (0.7 + 0.3 * sin(t * 47.0))
	var cross_a := _window(1.35, 2.5, 0.15)
	var cb := []
	if cross_a > 0.0:
		rng.seed = 4000 + flick
		cb = U.branching_bolt(Vector3(-5.5, 1.3, 0.4), Vector3(5.5, 1.05, 0.2), rng, 4, 0.12)
	U.draw_bolts(cross_core, cross_halo, cb, eye, 0.04, cross_a)

	for ct in times:
		if frame == int(round(ct * FPS)):
			_capture.call_deferred(ct)
	if frame > int(round(times[times.size() - 1] * FPS)) + 2:
		print("LOOK done")
		get_tree().quit()


func _capture(ct: float) -> void:
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var p := out_dir.path_join("look_%s_t%.2f.png" % [renderer, ct])
	img.save_png(p)
	print("LOOK shot %s" % p)
