extends Node3D
## Renderer test bench (work package 32, step 1). Builds one small scene per scenario on a shared dark stage,
## measures the frame time at 1280 x 720 and checks with a picture metric whether the feature shows at all.
## Prints one line per scenario and one at the end:
##   BENCH {"id": ..., "ms_mean": ..., "ms_p50": ..., "ms_p95": ..., "frames": ..., "check": {...}}
##   BENCH_DONE {"renderer": ..., ...}
## Native: godot --path engine/lab/realistic --rendering-method <m> -- out=<dir> [only=a,b] [secs=3]
##   (writes <out>/bench_<id>.png and <out>/results.json; vsync is off in the project, so the time is uncapped)
## Web: the page URL may carry ?only=a,b&secs=3&hold=1. With hold=1 the bench sets window.__benchHold to the
##   scenario id after each picture and waits until the page clears it (web_bench.js takes a screenshot meanwhile).
##   In the browser the frame time cannot go below the display refresh (requestAnimationFrame).

const U := preload("res://lab_util.gd")
const W := 1280
const H := 720
const WARMUP_S := 1.0
const MAX_FRAMES := 400
const MIN_FRAMES := 5
## animation time used for the check pictures, so that a scenario and its control show the same moment
const HOLD_T := 1.7

## [id, control id or ""]. Collision rows compare with the same count without collision.
const SCEN := [
	["base", ""],
	["glow_off", ""], ["glow", "glow_off"],
	["p_cpu_2000", ""], ["p_cpu_10000", ""], ["p_cpu_50000", ""],
	["p_gpu_2000", ""], ["p_gpu_10000", ""], ["p_gpu_50000", ""],
	["p_gpu_2000_coll", "p_gpu_2000"], ["p_gpu_10000_coll", "p_gpu_10000"], ["p_gpu_50000_coll", "p_gpu_50000"],
	["lights8", ""], ["lights8_shadow", "lights8"],
	["ribbon", "base"], ["ribbon16", "base"],
	["distort_off", ""], ["distort", "distort_off"],
	["soft_off", ""], ["soft", "soft_off"],
]

var args := {}
var web := OS.has_feature("web")
var out_dir := ""
var root3: Node3D
var env: Environment
var cam: Camera3D
var anim_t := 0.0
var hold := false
var per_frame: Array[Callable] = []
var check_rect := Rect2i()
var shots := {}
var metric := {}
var results := []


func _ready() -> void:
	_parse_args()
	if not web:
		get_window().size = Vector2i(W, H)
	out_dir = args.get("out", "")
	if out_dir != "":
		DirAccess.make_dir_recursive_absolute(out_dir)
	var we := WorldEnvironment.new()
	env = Environment.new()
	we.environment = env
	add_child(we)
	var only: PackedStringArray = args.get("only", "").split(",", false)
	var secs := float(args.get("secs", "3"))
	var header := {
		"renderer": RenderingServer.get_current_rendering_method(),
		"driver": RenderingServer.get_current_rendering_driver_name(),
		"adapter": RenderingServer.get_video_adapter_name(),
		"adapter_vendor": RenderingServer.get_video_adapter_vendor(),
		"godot": Engine.get_version_info().string,
		"web": web,
		"size": [W, H],
		"viewport": [get_viewport().get_visible_rect().size.x, get_viewport().get_visible_rect().size.y],
		"cpu_particles_have_collision": "collision_mode" in CPUParticles3D.new(),
	}
	print("BENCH_START " + JSON.stringify(header))
	await get_tree().process_frame
	for s in SCEN:
		if only.size() > 0 and not only.has(s[0]):
			continue
		await _run(s[0], s[1], secs)
	header["results"] = results
	print("BENCH_DONE " + JSON.stringify({"renderer": header["renderer"], "count": results.size()}))
	if out_dir != "":
		var f := FileAccess.open(out_dir.path_join("results.json"), FileAccess.WRITE)
		f.store_string(JSON.stringify(header, "\t"))
		f.close()
	if web:
		JavaScriptBridge.eval("window.__benchDone = true")
	else:
		get_tree().quit()


func _parse_args() -> void:
	var list := OS.get_cmdline_user_args()
	if web:
		var q = JavaScriptBridge.eval("location.search")
		if q is String and q.length() > 1:
			list = PackedStringArray(q.substr(1).split("&"))
	for a in list:
		var kv := a.split("=", true, 1)
		args[kv[0]] = kv[1].uri_decode() if kv.size() > 1 else "1"


func _process(delta: float) -> void:
	if not hold:
		anim_t += delta
	for c in per_frame:
		c.call(anim_t)


func _clear() -> void:
	per_frame.clear()
	if root3:
		root3.queue_free()
	root3 = Node3D.new()
	add_child(root3)
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.02, 0.025, 0.035)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.25, 0.27, 0.32)
	env.ambient_light_energy = 0.6
	env.glow_enabled = false
	env.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	cam = U.stage(root3, Vector3(0, 4, 9), Vector3(0, 1, 0), 50.0)
	var sun := DirectionalLight3D.new()
	sun.light_energy = 0.5
	sun.rotation_degrees = Vector3(-55, 30, 0)
	root3.add_child(sun)
	check_rect = Rect2i(0, 0, W, H)


func _run(id: String, control: String, secs: float) -> void:
	_clear()
	_build(id)
	anim_t = 0.0
	hold = false
	await get_tree().process_frame
	var t_start := Time.get_ticks_usec()
	while Time.get_ticks_usec() - t_start < WARMUP_S * 1e6:
		await get_tree().process_frame
	var times := PackedFloat32Array()
	var last := Time.get_ticks_usec()
	var t0 := last
	while times.size() < MAX_FRAMES and (Time.get_ticks_usec() - t0 < secs * 1e6 or times.size() < MIN_FRAMES):
		await get_tree().process_frame
		var now := Time.get_ticks_usec()
		times.append((now - last) / 1000.0)
		last = now
	var draw_calls := RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME)
	var prims := RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME)
	# check picture at a fixed animation time (particles keep running: they cannot be held)
	hold = true
	anim_t = HOLD_T
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	shots[id] = img
	var sorted := times.duplicate()
	sorted.sort()
	var sum := 0.0
	for t in times:
		sum += t
	var r := {
		"id": id,
		"frames": times.size(),
		"ms_mean": snappedf(sum / times.size(), 0.01),
		"ms_p50": snappedf(sorted[sorted.size() / 2], 0.01),
		"ms_p95": snappedf(sorted[mini(sorted.size() - 1, int(sorted.size() * 0.95))], 0.01),
		"draw_calls": draw_calls,
		"primitives": prims,
		"check": _check(id, control, img),
	}
	results.append(r)
	print("BENCH " + JSON.stringify(r))
	if out_dir != "":
		img.save_png(out_dir.path_join("bench_%s.png" % id))
	if web and args.get("hold", "") == "1":
		JavaScriptBridge.eval("window.__benchHold = '%s'" % id)
		var waited := Time.get_ticks_msec()
		while str(JavaScriptBridge.eval("window.__benchHold || ''")) != "" and Time.get_ticks_msec() - waited < 20000:
			await get_tree().process_frame


func _check(id: String, control: String, img: Image) -> Dictionary:
	var c := {"rect": [check_rect.position.x, check_rect.position.y, check_rect.size.x, check_rect.size.y]}
	if id.begins_with("glow"):
		c["annulus_mean_lum"] = snappedf(metric["glow_ring"].call(img), 0.0001)
	elif id.begins_with("p_"):
		c["bright_px_floor_patch"] = U.bright_px(img, check_rect, 0.35)
	if control != "" and shots.has(control):
		var ref: Image = shots[control]
		c["control"] = control
		c["diff_px"] = U.diff_px(img, ref, check_rect)
		if id.begins_with("glow"):
			var a: float = c["annulus_mean_lum"]
			var b: float = metric["glow_ring"].call(ref)
			c["control_annulus_mean_lum"] = snappedf(b, 0.0001)
			c["ratio"] = snappedf(a / maxf(b, 1e-4), 0.01)
		elif id.begins_with("p_"):
			var b := U.bright_px(ref, check_rect, 0.35)
			c["control_bright_px_floor_patch"] = b
			c["ratio"] = snappedf(float(c["bright_px_floor_patch"]) / maxf(b, 1.0), 0.01)
	return c


func _build(id: String) -> void:
	if id == "base":
		return
	if id.begins_with("glow"):
		_build_glow(id == "glow")
	elif id.begins_with("p_"):
		var parts := id.split("_")
		_build_particles(parts[1] == "gpu", int(parts[2]), parts.size() > 3)
	elif id.begins_with("lights8"):
		_build_lights(id.ends_with("shadow"))
	elif id.begins_with("ribbon"):
		_build_ribbons(16 if id == "ribbon16" else 1)
	elif id.begins_with("distort"):
		_build_distort(id == "distort")
	elif id.begins_with("soft"):
		_build_soft(id == "soft")


func _build_glow(on: bool) -> void:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.2, 0.4, 0.8)
	m.emission_enabled = true
	m.emission = Color(0.45, 0.7, 1.0)
	m.emission_energy_multiplier = 8.0
	var s := SphereMesh.new()
	s.radius = 0.35
	s.height = 0.7
	var c := Vector3(0, 1.2, 0)
	U.mesh_node(root3, s, m, c)
	env.glow_enabled = on
	env.glow_intensity = 1.0
	env.glow_bloom = 0.0
	env.glow_hdr_threshold = 1.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	for i in 7:
		env.set_glow_level(i, 1.0 if i < 6 else 0.0)
	var centre := cam.unproject_position(c)
	var rad := centre.distance_to(cam.unproject_position(c + cam.global_basis.x * 0.35))
	check_rect = Rect2i(Vector2i(centre - Vector2(rad, rad) * 3.0), Vector2i(Vector2(rad, rad) * 6.0))
	# ring between 1.3 and 3 sphere radii on screen: only glow can light it (the floor there is dark)
	metric["glow_ring"] = func(img: Image) -> float:
		var sum := 0.0
		var n := 0
		for y in range(int(centre.y - rad * 3), int(centre.y + rad * 3), 2):
			for x in range(int(centre.x - rad * 3), int(centre.x + rad * 3), 2):
				var d := Vector2(x, y).distance_to(centre)
				if d > rad * 1.3 and d < rad * 3.0 and x >= 0 and y >= 0 and x < W and y < H:
					sum += U.lum(img.get_pixel(x, y))
					n += 1
		return sum / maxi(n, 1)


func _spark_material() -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	m.vertex_color_use_as_albedo = true
	m.albedo_color = Color(0.6, 0.85, 1.0)
	return m


## Particles fall from a 2.6 x 2.6 m sheet 3 m up. With ground collision they come to rest on the floor patch
## (check: bright pixels in the patch); without, they fall through the floor and vanish.
func _build_particles(gpu: bool, count: int, collide: bool) -> void:
	var q := QuadMesh.new()
	q.size = Vector2(0.05, 0.05)
	q.material = _spark_material()
	var p: GeometryInstance3D
	if gpu:
		var g := GPUParticles3D.new()
		var pm := ParticleProcessMaterial.new()
		pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
		pm.emission_box_extents = Vector3(1.3, 0.05, 1.3)
		pm.direction = Vector3.UP
		pm.spread = 180.0
		pm.initial_velocity_min = 0.0
		pm.initial_velocity_max = 0.5
		pm.gravity = Vector3(0, -9.8, 0)
		if collide:
			pm.collision_mode = ParticleProcessMaterial.COLLISION_RIGID
			pm.collision_friction = 1.0
			pm.collision_bounce = 0.0
			var box := GPUParticlesCollisionBox3D.new()
			box.size = Vector3(20, 2, 20)
			box.position = Vector3(0, -1, 0)
			root3.add_child(box)
		g.process_material = pm
		g.draw_pass_1 = q
		g.amount = count
		g.lifetime = 3.0
		g.visibility_aabb = AABB(Vector3(-10, -10, -10), Vector3(20, 20, 20))
		g.collision_base_size = 0.02
		p = g
	else:
		var c := CPUParticles3D.new()
		c.mesh = q
		c.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
		c.emission_box_extents = Vector3(1.3, 0.05, 1.3)
		c.direction = Vector3.UP
		c.spread = 180.0
		c.initial_velocity_min = 0.0
		c.initial_velocity_max = 0.5
		c.gravity = Vector3(0, -9.8, 0)
		c.amount = count
		c.lifetime = 3.0
		p = c
	p.position = Vector3(0, 3, 0)
	root3.add_child(p)
	check_rect = U.screen_rect(cam, [Vector3(-1.3, 0, -1.3), Vector3(1.3, 0, -1.3), Vector3(-1.3, 0, 1.3),
		Vector3(1.3, 0, 1.3)])
	# leave out the band the falling sheet covers in front of the patch: keep the near half of the patch only
	check_rect = Rect2i(check_rect.position.x, check_rect.position.y + check_rect.size.y / 2,
		check_rect.size.x, check_rect.size.y / 2)


func _props() -> void:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.5, 0.5, 0.52)
	for i in 6:
		var b := BoxMesh.new()
		b.size = Vector3(0.4, 1.6, 0.4)
		var a := TAU * i / 6.0
		U.mesh_node(root3, b, m, Vector3(cos(a) * 1.6, 0.8, sin(a) * 1.6))
	var s := SphereMesh.new()
	s.radius = 0.5
	s.height = 1.0
	U.mesh_node(root3, s, m, Vector3(0, 0.5, 0))


func _build_lights(shadows: bool) -> void:
	_props()
	var lights := []
	for i in 8:
		var l := OmniLight3D.new()
		l.light_color = Color.from_hsv(i / 8.0, 0.6, 1.0)
		l.light_energy = 2.0
		l.omni_range = 4.0
		l.shadow_enabled = shadows
		root3.add_child(l)
		lights.append(l)
	per_frame.append(func(t: float) -> void:
		for i in lights.size():
			var a := TAU * i / lights.size() + t * 0.8
			lights[i].position = Vector3(cos(a) * 2.6, 1.0 + 0.4 * sin(t * 2.0 + i), sin(a) * 2.6))


## Ribbons following a moving tip, rebuilt every frame from a 128-point history (no history needed: the tip path
## is analytic, so the ribbon is evaluated over the last 0.6 s each frame).
func _build_ribbons(count: int) -> void:
	var mat := U.strip_material(Color(0.45, 0.7, 1.0), 2.5)
	var ims := []
	for i in count:
		ims.append(U.immediate(root3, mat))
	per_frame.append(func(t: float) -> void:
		for k in ims.size():
			var im: ImmediateMesh = ims[k]
			im.clear_surfaces()
			im.surface_begin(Mesh.PRIMITIVE_TRIANGLES)
			var pts := PackedVector3Array()
			var w := PackedFloat32Array()
			var al := PackedFloat32Array()
			var r := 1.2 + 0.15 * k
			for j in 128:
				var u := j / 127.0
				var tt := t - (1.0 - u) * 0.6 + k * 0.37
				pts.append(Vector3(cos(tt * 5.0) * r, 1.0 + 0.4 * sin(tt * 3.0) + k * 0.05, sin(tt * 5.0) * r))
				w.append(0.3 * u)
				al.append(u)
			U.add_strip(im, pts, w, al, cam.global_position)
			im.surface_end())


func _stripes(z: float) -> void:
	var white := StandardMaterial3D.new()
	white.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	white.albedo_color = Color(0.9, 0.9, 0.9)
	for i in 10:
		var b := BoxMesh.new()
		b.size = Vector3(0.25, 3.0, 0.1)
		U.mesh_node(root3, b, white, Vector3(-4.5 + i, 1.5, z))


func _build_distort(on: bool) -> void:
	_stripes(-2.0)
	var m := ShaderMaterial.new()
	m.shader = preload("res://distort.gdshader")
	m.set_shader_parameter("strength", 0.03 if on else 0.0)
	var q := QuadMesh.new()
	q.size = Vector2(3, 2)
	U.mesh_node(root3, q, m, Vector3(0, 1.3, 0))
	per_frame.append(func(t: float) -> void: m.set_shader_parameter("phase", t * 4.0))
	check_rect = U.screen_rect(cam, [Vector3(-1.5, 0.3, 0), Vector3(1.5, 2.3, 0)])


## A glowing card standing in the floor, half of it below. Soft fade dims it along the line where it meets the
## floor; the check counts changed pixels in a band around that line.
func _build_soft(on: bool) -> void:
	var m := ShaderMaterial.new()
	m.shader = preload("res://soft.gdshader")
	m.set_shader_parameter("fade", 0.5 if on else 0.0)
	var q := QuadMesh.new()
	q.size = Vector2(3, 2)
	U.mesh_node(root3, q, m, Vector3(0, 0, 1))
	check_rect = U.screen_rect(cam, [Vector3(-1.5, 0, 1), Vector3(1.5, 0.6, 1)])
	check_rect = check_rect.grow(6)
