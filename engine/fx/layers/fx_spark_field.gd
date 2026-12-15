extends "res://fx/layers/fx_layer.gd"
## Spark field: thousands of GPU sparks (format 0.2, realistic pack; usable by every pack). One GPUParticles3D with
## ground collision, so sparks land, slide, stop and fade on the floor. Where they are born (`emit`):
## - point: a ball of `radius` around `offset` (with an anchor: around the anchor);
## - ring: a ring of `radius` around `offset`, lying across `axis`; `outward` pushes them away from its centre;
## - path: along the path the `path_anchor` (default weapon_tip) travelled from `path_back` s before the layer's start
##   to the end of its emission (sparks shed by a swing); without characters along `path` (effect-space points);
## - volume: a box of half size `extents` around `offset` (haze motes, embers: see the embers layer).
## `emit_time` 0 = a burst at the start, else they are born over that many seconds. Each spark lives `life` s
## (`life_jitter` shortens some), flies at `speed_min`..`speed_max` along `direction` within `spread` degrees, falls
## with `gravity`, slows by `drag` m/s every second, bounces with `bounce` and slides with `1 - friction` on the floor
## (`collide`). Fast sparks stretch along their velocity to `stretch` x their size at `stretch_speed`. Colour over
## life: ramp value `heat_from` -> `heat_to` (`heat_jitter` makes some cooler), times `intensity` (default 2: bright
## range, so they glow in the realistic pack); they fade in over the first `fade_in` and out over the last `fade_out` of
## their life.
## Motion streaks (work package 80b): `core` (0..1) turns the middle of each streak white-hot while its edge keeps the
## colour, `core_width` its width as a share of the streak, `tail_fade` (0..1) makes the head bright and the tail fade out.
## `count` sparks in captures; the web player draws at most `budget` (0 = no cap). Particles are simulated on the GPU
## and stepped to the layer's time with request_particles_process: a held frame is the same picture every time.

const SHADER := preload("res://fx/fx_points.gdshader")
const Gpu := preload("res://fx/fx_gpu.gd")
const Keep := preload("res://fx/fx_keep.gd")
const Sparks := preload("res://fx/layers/fx_sparks.gd")
## The CPU fallback (spec 92d, where GPU particles are off: fx_gpu.gd) simulates at most this many sparks, at 60 steps a
## second, and draws them with the same draw shader in one MultiMesh.
const CPU_CAP := 400
const CPU_STEP := 1.0 / 60.0
## The vortex's ring of attractors (_vortex_field), and the share of `vortex` each gives where they overlap.
const VORTEX_SPHERES := 6
const VORTEX_GAIN := 0.5

const Curves := preload("res://fx/fx_curves.gd")

@export var count := 3000
@export var budget := 6000
@export_enum("point", "ring", "path", "volume") var emit: String = "point"
@export var offset := Vector3(0, 1.0, 0)
@export var radius := 0.15
@export var axis := Vector3.UP
@export var extents := Vector3(1, 0.5, 1)
@export var path: Array = []
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var path_anchor: String = "weapon_tip"
@export var path_back := 0.3
## `emit: path` along a curve (fx_curves.gd, docs/any-shape-any-motion.md) as it is at the layer's start (all its copies)
@export var emit_curve := {}
@export var emit_time := 0.0
@export var direction := Vector3.UP
@export_range(0.0, 180.0) var spread := 60.0
@export_range(0.0, 1.0) var flatness := 0.0
@export var speed_min := 2.0
@export var speed_max := 8.0
@export var outward := 0.0
@export var gravity := 6.0
@export var drag := 1.5
@export var turbulence := 0.0
@export var collide := true
@export_range(0.0, 1.0) var bounce := 0.2
@export_range(0.0, 1.0) var friction := 0.8
@export_range(0.0, 1.0) var life_jitter := 0.5
@export var size := 0.025
@export var size_jitter := 0.4
@export var stretch := 6.0
@export var stretch_speed := 8.0
@export var heat_from := 1.0
@export var heat_to := 0.45
@export_range(0.0, 1.0) var heat_jitter := 0.3
@export_range(0.0, 1.0) var fade_out := 0.4
@export_range(0.0, 1.0) var fade_in := 0.0
@export var soft := 3.0
@export var depth_fade := 0.0
@export var billboard := false
@export_range(0.0, 1.0) var core := 0.0
@export_range(0.05, 1.0) var core_width := 0.35
@export_range(0.0, 1.0) var tail_fade := 0.0
@export_range(0.0, 1.0) var flicker := 0.0  ## each particle's brightness flickers as it drifts (embers); 0 = steady
@export var flicker_rate := 40.0  ## flicker cycles per metre travelled
## Force fields (plan D3), in the layer's space, all off at 0 (the same fields as the sparks layer, on the GPU):
## `attract` m/s2 towards `attract_point` (below 0 pushes away), fading to nothing at `attract_radius`;
## `vortex` m/s2 around the upright axis through `vortex_center` (above 0 counter-clockwise seen from above) and
## `vortex_pull` m/s2 in towards it, within `vortex_radius` of the axis. `turbulence_scale`: larger = bigger, smoother
## swirls of `turbulence`.
@export var attract := 0.0
@export var attract_point := Vector3(0, 1, 0)
@export var attract_radius := 3.0
@export var vortex := 0.0
@export var vortex_center := Vector3.ZERO
@export var vortex_pull := 0.0
@export var vortex_radius := 2.0
@export var turbulence_scale := 2.5


func _init() -> void:
	additive = true
	intensity = 2.0
	life = 1.6


func tail() -> float:
	return maxf(emit_time, 0.0)


## The number of sparks this build draws: `count`, capped by `budget` in the web player.
func drawn_count(inst) -> int:
	var n := maxi(count, 1)
	if inst.web_preview and budget > 0:
		n = mini(n, budget)
	return n


func build(inst) -> Node3D:
	if not Gpu.supported():
		return _build_cpu(inst)
	var sc: float = inst.scale_mul
	var p := GPUParticles3D.new()
	p.amount = drawn_count(inst)
	p.lifetime = maxf(life, 0.01)
	p.one_shot = true
	p.explosiveness = clampf(1.0 - maxf(emit_time, 0.0) / maxf(life, 0.01), 0.0, 1.0)
	p.randomness = 0.0
	p.emitting = false
	p.speed_scale = 0.0  # time only moves through request_particles_process (update), so seeks and loops repeat
	p.use_fixed_seed = true
	p.seed = inst.rng.randi()
	p.local_coords = false  # world space: sparks already born stay where they were born (format 0.2 rule)
	p.collision_base_size = size * sc * 0.5
	p.visibility_aabb = AABB(Vector3(-30, -5, -30), Vector3(60, 25, 60))
	p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	p.process_material = _process_material(sc)
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	q.material = _draw_material(inst, sc)
	p.draw_pass_1 = q
	if collide:
		var floor_box := GPUParticlesCollisionBox3D.new()
		floor_box.name = "Floor"
		floor_box.top_level = true  # the ground of the stage, wherever the layer's anchor is
		floor_box.size = Vector3(60, 2, 60)
		floor_box.position = Vector3(0, -1, 0)
		p.add_child(floor_box)
	if attract != 0.0:
		var at := GPUParticlesAttractorSphere3D.new()
		at.name = "Attract"
		at.position = attract_point * sc
		at.radius = maxf(attract_radius, 0.01) * sc
		at.strength = attract * sc
		at.attenuation = 1.0
		p.add_child(at)
	if vortex != 0.0 or vortex_pull != 0.0:
		p.add_child(_vortex_field(sc))
	p.set_meta("t", -1.0)
	return p


## The draw material of every spark (fx_points.gdshader), GPU or CPU.
func _draw_material(inst, sc: float) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = SHADER
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("billboard", 1.0 if billboard else 0.0)
	m.set_shader_parameter("soft", soft)
	m.set_shader_parameter("depth_fade", depth_fade * sc)
	m.set_shader_parameter("core", core)
	m.set_shader_parameter("core_width", core_width)
	m.set_shader_parameter("tail", tail_fade)
	m.set_shader_parameter("flicker", flicker)
	m.set_shader_parameter("flicker_rate", flicker_rate)
	m.render_priority = (1 if additive else 0) + priority + (2 if on_top else 0)
	return m


## The vortex as a ring of sphere attractors around the upright axis through `vortex_center` (vector field attractors
## do not run in the Compatibility renderer): each pushes along the circle (directionality 1, its -Z along the turn) with
## `vortex`, and one at the centre pulls in with `vortex_pull`. All fade to nothing `vortex_radius` from the axis.
func _vortex_field(sc: float) -> Node3D:
	var root := Node3D.new()
	root.name = "Vortex"
	root.position = vortex_center * sc
	var r := maxf(vortex_radius, 0.05) * sc
	var n := VORTEX_SPHERES
	if vortex != 0.0:
		for i in n:
			var ang := TAU * float(i) / n
			var radial := Vector3(cos(ang), 0, sin(ang))
			var tangent := Vector3.UP.cross(radial)  # counter-clockwise seen from above
			for y in [0.0, r]:
				var at := GPUParticlesAttractorSphere3D.new()
				at.name = "Turn%d_%d" % [i, int(y > 0.0)]
				at.position = radial * r * 0.55 + Vector3(0, y, 0)
				at.radius = r * 0.75
				at.directionality = 1.0
				at.attenuation = 0.5
				at.strength = vortex * sc * VORTEX_GAIN
				# the push is along the attractor's -Z
				at.basis = Basis.looking_at(tangent, Vector3.UP)
				root.add_child(at)
	if vortex_pull != 0.0:
		for y in [0.0, r]:
			var pull := GPUParticlesAttractorSphere3D.new()
			pull.name = "Pull%d" % int(y > 0.0)
			pull.position = Vector3(0, y, 0)
			pull.radius = r
			pull.attenuation = 0.5
			pull.strength = vortex_pull * sc
			root.add_child(pull)
	return root


func _process_material(sc: float) -> ParticleProcessMaterial:
	var pm := ParticleProcessMaterial.new()
	Keep.keep(pm)  # its generated shader stays compiled for the next loop (fx_keep.gd)
	match emit:
		"ring":
			pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_RING
			pm.emission_ring_axis = axis.normalized() if axis.length() > 0.0001 else Vector3.UP
			pm.emission_ring_radius = radius * sc
			pm.emission_ring_inner_radius = radius * sc * 0.85
			pm.emission_ring_height = 0.02 * sc
		"volume":
			pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
			pm.emission_box_extents = extents * sc
		_:  # point; path sets its points on the first update (it needs the stage posed)
			pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
			pm.emission_sphere_radius = maxf(radius * sc, 0.001)
	pm.emission_shape_offset = offset * sc
	pm.velocity_pivot = offset * sc
	pm.direction = direction.normalized() if direction.length() > 0.0001 else Vector3.UP
	pm.spread = spread
	pm.flatness = flatness
	pm.initial_velocity_min = speed_min * sc
	pm.initial_velocity_max = speed_max * sc
	if outward != 0.0:
		pm.radial_velocity_min = outward * sc * 0.6
		pm.radial_velocity_max = outward * sc
	pm.gravity = Vector3(0, -gravity * sc, 0)
	pm.damping_min = drag * sc * 0.7
	pm.damping_max = drag * sc
	pm.attractor_interaction_enabled = attract != 0.0 or vortex != 0.0 or vortex_pull != 0.0
	if turbulence > 0.0:
		pm.turbulence_enabled = true
		pm.turbulence_noise_strength = 1.0
		pm.turbulence_noise_scale = turbulence_scale
		pm.turbulence_influence_min = turbulence * 0.05
		pm.turbulence_influence_max = turbulence * 0.1
	pm.lifetime_randomness = life_jitter
	pm.particle_flag_align_y = not billboard
	pm.scale_min = size * sc * (1.0 - size_jitter)
	pm.scale_max = size * sc * (1.0 + size_jitter)
	if not billboard and stretch > 1.0:
		var cx := Curve.new()
		cx.add_point(Vector2(0, 1))
		cx.add_point(Vector2(1, 1))
		var cy := Curve.new()
		cy.max_value = stretch
		cy.add_point(Vector2(0, 1))
		cy.add_point(Vector2(1, stretch))
		var ct := CurveXYZTexture.new()
		ct.curve_x = cx
		ct.curve_y = cy
		ct.curve_z = cx
		pm.scale_over_velocity_curve = ct
		pm.scale_over_velocity_min = 0.0
		pm.scale_over_velocity_max = maxf(stretch_speed * sc, 0.01)
	if collide:
		pm.collision_mode = ParticleProcessMaterial.COLLISION_RIGID
		pm.collision_bounce = bounce
		pm.collision_friction = friction
		pm.collision_use_scale = false
	var g := Gradient.new()
	var f := clampf(1.0 - fade_out, 0.0, 0.999)
	var fi := clampf(fade_in, 0.0, f * 0.999)
	g.set_color(0, Color(heat_from, 1, 1, 0.0 if fi > 0.001 else 1.0))
	g.set_color(1, Color(heat_to, 1, 1, 0))
	if fi > 0.001:
		g.add_point(fi, Color(lerpf(heat_from, heat_to, fi), 1, 1, 1))
	if f > 0.001:
		g.add_point(f, Color(lerpf(heat_from, heat_to, f), 1, 1, 1))
	var gt := GradientTexture1D.new()
	gt.gradient = g
	pm.color_ramp = gt
	if heat_jitter > 0.0:
		var gi := Gradient.new()
		gi.set_color(0, Color(1, 1, 1, 1))
		gi.set_color(1, Color(1.0 - heat_jitter, 1, 1, 1))
		var git := GradientTexture1D.new()
		git.gradient = gi
		pm.color_initial_ramp = git
	return pm


## Path emission: where `path_anchor` was from `path_back` s before the start to the end of the emission (effect
## space), else `path`. Empty = no path (the layer falls back to a point).
func path_points(inst) -> PackedVector3Array:
	var out := PackedVector3Array()
	if not emit_curve.is_empty():
		# the curve as it is at the layer's start (fx_curves.gd), in effect space
		var ctx := Curves.Ctx.new()
		ctx.inst = inst
		ctx.life = life
		ctx.start = start
		ctx.t = 0.0
		ctx.seed = inst.rng.seed
		for ci in Curves.copies(emit_curve):
			out.append_array(Curves.evaluate(emit_curve, ctx, 47, ci).pts)
		return out
	if inst.has_anchors() and path_anchor != "none":
		var t0 := start - maxf(path_back, 0.0)
		var t1 := start + maxf(emit_time, 0.0)
		var n := 48
		for i in n:
			out.append(inst.anchor_point(path_anchor, lerpf(t0, t1, float(i) / (n - 1))))
		inst.restore_pose()
	elif path.size() >= 2:
		for i in path.size() - 1:
			var a := Vector3(float(path[i][0]), float(path[i][1]), float(path[i][2]))
			var b := Vector3(float(path[i + 1][0]), float(path[i + 1][1]), float(path[i + 1][2]))
			for k in 12:
				out.append(a.lerp(b, k / 12.0))
		var e: Array = path[path.size() - 1]
		out.append(Vector3(float(e[0]), float(e[1]), float(e[2])))
	return out


func _set_path(inst, p: GPUParticles3D) -> void:
	var pts := path_points(inst)
	if pts.size() < 2:
		return
	var sc: float = inst.scale_mul
	var to_local: Transform3D = p.global_transform.affine_inverse() * (inst as Node3D).global_transform
	var img := Image.create(pts.size(), 1, false, Image.FORMAT_RGBF)
	for i in pts.size():
		var l: Vector3 = to_local * (pts[i] * sc)
		img.set_pixel(i, 0, Color(l.x, l.y, l.z))
	var pm := p.process_material as ParticleProcessMaterial
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_POINTS
	pm.emission_point_texture = ImageTexture.create_from_image(img)
	pm.emission_point_count = pts.size()
	pm.emission_shape_offset = Vector3.ZERO


func update(inst, node: Node3D, t: float) -> void:
	if node is MultiMeshInstance3D:
		_update_cpu(inst, node as MultiMeshInstance3D, t)
		return
	var p := node as GPUParticles3D
	var last: float = p.get_meta("t")
	if last < 0.0 or t < last:
		if last < 0.0 and emit == "path":
			_set_path(inst, p)
		p.restart()
		p.speed_scale = 0.0
		p.emitting = true
		last = 0.0
	if t > last:
		p.request_particles_process(t - last)
	p.set_meta("t", t)


# ---- CPU fallback (spec 92d) ------------------------------------------------------------------------------------------
# The same sparks, fewer of them (CPU_CAP), simulated in world space in script: born over `emit_time` in the emit shape,
# a cone of `spread` around `direction`, gravity, linear drag (the GPU path's damping), turbulence (curl noise), the
# attractor and the vortex, and the floor (bounce, friction). Drawn by fx_points.gdshader from each instance's transform,
# as the GPU path's particles: X = width, Y = the velocity's direction x the streak's length.

func _build_cpu(inst) -> Node3D:
	var sc: float = inst.scale_mul
	var own := RandomNumberGenerator.new()
	own.seed = inst.rng.randi()  # one number, as the GPU path takes for its seed: the layers after it stay the same
	var n := mini(drawn_count(inst), CPU_CAP)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	q.material = _draw_material(inst, sc)
	mm.mesh = q
	mm.instance_count = n
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mmi.extra_cull_margin = 64.0
	var parts := []
	var emit_span := clampf(maxf(emit_time, 0.0), 0.0, life)
	for i in n:
		parts.append({"born": emit_span * float(i) / maxf(float(n), 1.0), "life": life * (1.0 - life_jitter * own.randf()),
			"u": Vector3(own.randf(), own.randf(), own.randf()), "dir": Vector3(own.randf(), own.randf(), 0.0),
			"speed": own.randf(), "out": own.randf(), "damp": own.randf(), "size": own.randf(), "heat": own.randf(), "alive": false,
			"p": Vector3.ZERO, "v": Vector3.ZERO})
	mmi.set_meta("parts", parts)
	mmi.set_meta("t", -1.0)
	mmi.set_meta("cpu", true)
	return mmi


func _cpu_birth(inst, node: Node3D, s: Dictionary, path_pts: PackedVector3Array) -> void:
	var sc: float = inst.scale_mul
	var u: Vector3 = s["u"]
	var local := offset * sc
	match emit:
		"ring":
			var ax := axis.normalized() if axis.length() > 0.0001 else Vector3.UP
			var side := ax.cross(Vector3.RIGHT if absf(ax.dot(Vector3.RIGHT)) < 0.9 else Vector3.FORWARD).normalized()
			var a := u.x * TAU
			var r := radius * sc * lerpf(0.85, 1.0, u.y)
			local += (side * cos(a) + ax.cross(side) * sin(a)) * r
		"volume":
			local += Vector3(u.x * 2.0 - 1.0, u.y * 2.0 - 1.0, u.z * 2.0 - 1.0) * extents * sc
		"path":
			if path_pts.size() >= 2:
				local = path_pts[int(u.x * (path_pts.size() - 1))] * sc
			else:
				local += _ball(u) * radius * sc
		_:
			local += _ball(u) * maxf(radius * sc, 0.001)
	var d := direction.normalized() if direction.length() > 0.0001 else Vector3.UP
	var dd: Vector3 = s["dir"]
	var cone := Sparks._cone_at(d, deg_to_rad(spread), dd.x, dd.y)
	cone.y *= (1.0 - flatness)
	var v := cone.normalized() * lerpf(speed_min, speed_max, float(s["speed"])) * sc
	if outward != 0.0:
		var rad := local - offset * sc
		if rad.length() > 0.0001:
			v += rad.normalized() * outward * sc * lerpf(0.6, 1.0, float(s["out"]))
	var xf := node.global_transform
	s["p"] = xf * local
	s["v"] = xf.basis * v
	s["alive"] = true


static func _ball(u: Vector3) -> Vector3:
	var z := u.x * 2.0 - 1.0
	var a := u.y * TAU
	var r := sqrt(maxf(0.0, 1.0 - z * z))
	return Vector3(r * cos(a), z, r * sin(a)) * pow(u.z, 1.0 / 3.0)


func _cpu_step(inst, node: Node3D, parts: Array, t: float, dt: float, path_pts: PackedVector3Array) -> void:
	var sc: float = inst.scale_mul
	var xf := node.global_transform
	var fields := attract != 0.0 or vortex != 0.0 or vortex_pull != 0.0
	for s: Dictionary in parts:
		var age: float = t - float(s["born"])
		if age < 0.0 or age > float(s["life"]):
			continue
		if not s["alive"]:
			_cpu_birth(inst, node, s, path_pts)
		var v: Vector3 = s["v"]
		var p: Vector3 = s["p"]
		v.y -= gravity * sc * dt
		if turbulence > 0.0:
			v += Sparks.curl(p / maxf(sc, 0.0001), t, turbulence_scale, 0.5) * turbulence * sc * 0.6 * dt
		if fields:
			var lp: Vector3 = xf.affine_inverse() * p / maxf(sc, 0.0001)
			var a := Vector3.ZERO
			if attract != 0.0:
				var to := attract_point - lp
				var dist := to.length()
				if dist > 0.001:
					a += to / dist * attract * clampf(1.0 - dist / maxf(attract_radius, 0.01), 0.0, 1.0)
			if vortex != 0.0 or vortex_pull != 0.0:
				var r := lp - vortex_center
				r.y = 0.0
				var dist := r.length()
				if dist > 0.001 and dist < vortex_radius:
					var k := 1.0 - dist / maxf(vortex_radius, 0.05)
					a += (Vector3.UP.cross(r) / dist * vortex - r / dist * vortex_pull) * k
			v += xf.basis * a * sc * dt
		var damp := lerpf(0.7, 1.0, float(s["damp"])) * drag * sc * dt
		var spd := v.length()
		if spd > 0.0:
			v *= maxf(spd - damp, 0.0) / spd
		p += v * dt
		var floor_h := size * sc * 0.5
		if collide and p.y < floor_h and v.y < 0.0:
			p.y = floor_h
			v.y = -v.y * bounce
			v.x *= 1.0 - friction
			v.z *= 1.0 - friction
		s["v"] = v
		s["p"] = p


func _update_cpu(inst, node: MultiMeshInstance3D, t: float) -> void:
	var parts: Array = node.get_meta("parts")
	var last: float = node.get_meta("t")
	if last < 0.0 or t < last - 0.000001:
		for s: Dictionary in parts:
			s["alive"] = false
		last = 0.0
		if emit == "path" and not node.has_meta("path"):
			node.set_meta("path", path_points(inst))
	var path_pts: PackedVector3Array = node.get_meta("path") if node.has_meta("path") else PackedVector3Array()
	while last + CPU_STEP <= t:
		last += CPU_STEP
		_cpu_step(inst, node, parts, last, CPU_STEP, path_pts)
	node.set_meta("t", last)
	var sc: float = inst.scale_mul
	var to_local := node.global_transform.affine_inverse()
	var mm := node.multimesh
	var f := clampf(1.0 - fade_out, 0.0, 0.999)
	var fi := clampf(fade_in, 0.0, f * 0.999)
	for i in parts.size():
		var s: Dictionary = parts[i]
		var age: float = t - float(s["born"])
		var L: float = s["life"]
		if not s["alive"] or age < 0.0 or age > L:
			mm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ONE * 0.00001), Vector3(0, -1000, 0)))
			continue
		var k := age / L
		var a := 1.0
		if fi > 0.001 and k < fi:
			a = k / fi
		elif k > f:
			a = (1.0 - k) / maxf(1.0 - f, 0.001)
		var heat := lerpf(heat_from, heat_to, k) * (1.0 - heat_jitter * float(s["heat"]))
		mm.set_instance_color(i, Color(heat, 1, 1, clampf(a, 0.0, 1.0)))
		var w := size * sc * lerpf(1.0 - size_jitter, 1.0 + size_jitter, float(s["size"]))
		var v: Vector3 = to_local.basis * (s["v"] as Vector3)
		var y := Vector3.UP * w
		if not billboard and v.length() > 0.0001:
			var st := 1.0
			if stretch > 1.0:
				st = lerpf(1.0, stretch, clampf(v.length() / maxf(stretch_speed * sc, 0.01), 0.0, 1.0))
			y = v.normalized() * w * st
		var x := (Vector3.RIGHT if absf(y.normalized().dot(Vector3.RIGHT)) < 0.95 else Vector3.FORWARD) * w
		mm.set_instance_transform(i, Transform3D(Basis(x, y, x.cross(y).normalized() * w), to_local * (s["p"] as Vector3)))
