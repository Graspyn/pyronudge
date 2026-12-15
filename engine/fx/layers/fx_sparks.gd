extends "res://fx/layers/fx_layer.gd"
## Sparks, embers, shards, coins, bubbles, glints as ONE MultiMesh (one draw call).
## STREAK: quad stretched along velocity, turned to the camera. FACE: camera-facing sprite that spins.
## Simulated with a fixed sub-step (gravity, drag, ground bounce, optional upward spiral).

const Ribbons := preload("res://fx/fx_ribbons.gd")
const Gpu := preload("res://fx/fx_gpu.gd")
const GPU_SHADER := preload("res://fx/fx_sparks_gpu.gdshader")
## Widest band of the GPU path's data texture (pieces per band; more pieces add bands below).
const GPU_COLS := 2048

enum Orient { STREAK, FACE }

@export var textures := PackedStringArray(["spark"])
@export var orient := Orient.STREAK
@export var count := 16
@export var origin := Vector3.ZERO
@export var origin_radius := 0.1
@export var direction := Vector3.UP
@export var cone_deg := 70.0
@export var flat := 0.0
@export var speed_min := 3.0
@export var speed_max := 6.0
@export var gravity := 9.0
@export var drag := 1.5
@export var bounce := 0.0  ## 0 = fall through the ground, 0.3..0.6 = bounces
@export var friction := 0.0  ## v6: > 0 = particles settle where they land (coals, embers, ice bits) instead of sliding
@export var life_min := 0.3
@export var size := 0.07
@export var size_jitter := 0.3
@export var stretch := 5.0
@export var spin_speed := 6.0
@export var spiral := 0.0
@export var spiral_radius := 0.0
@export var delay_jitter := 0.0
@export var heat_min := 0.6
@export var heat_max := 1.0
@export var shrink := 0.6
## Particle shape sheets (library `lib_shape_*`, 4 x 4): with more than one cell each particle shows its own cell, picked
## at random; `cell_rate` > 0 plays the cells on from there at that many per second (a tumbling rock, a flickering
## ember), 0 keeps each particle's cell (16 different shards). 1 x 1 = one picture as before.
@export var cells := Vector2i(1, 1)
@export var cell_rate := 0.0
## Force fields (plan D3), in the layer's space, all off at 0: `attract` m/s2 towards `attract_point` (below 0 pushes
## away), fading to nothing at `attract_radius` (0 = the same pull everywhere); `vortex` m/s2 around the upright axis
## through `vortex_center` (above 0 turns counter-clockwise seen from above), `vortex_pull` m/s2 in towards that axis;
## `turbulence` m/s2 of curl noise (swirls that never pile pieces up), swirls about `turbulence_scale` m across, the
## field changing at `turbulence_speed`.
@export var attract := 0.0
@export var attract_point := Vector3(0, 1, 0)
@export var attract_radius := 0.0
@export var vortex := 0.0
@export var vortex_center := Vector3.ZERO
@export var vortex_pull := 0.0
@export var turbulence := 0.0
@export var turbulence_scale := 1.0
@export var turbulence_speed := 0.5
## Ribbon trails (plan D2, fx_ribbons.gd): > 0 = each piece draws where it was over the last `ribbon` seconds, a strip
## `ribbon_width` x its size wide at the piece, narrowing and fading to its end, on `ribbon_texture`.
@export var ribbon := 0.0
@export var ribbon_width := 1.0
@export var ribbon_texture := "lib_streak_soft"
## Where the pieces are simulated (spec 92d): off = the CPU (as before), on = the GPU, auto = the GPU from
## Gpu.GPU_AUTO_MIN pieces. The GPU path makes the same pieces and steps them the same way, so the picture is the same;
## what changes is the cost: the CPU path poses every piece in script each frame, the GPU path costs nothing there.
## It falls back to the CPU with ribbons, with anchor_follow continuous and where GPU particles are off (fx_gpu.gd).
@export_enum("off", "on", "auto") var gpu: String = "off"
## Height of the floor in the layer's space (not stored): a copy spawned at an event in the air (fx_instance.gd) has
## its floor below it.
var floor_y := 0.0


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	mm.mesh = q
	var n_cells := maxi(cells.x, 1) * maxi(cells.y, 1)
	mm.use_custom_data = n_cells > 1  # before instance_count: the buffer layout is fixed then
	mm.instance_count = count
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	var tex: Texture2D = inst.lib.tex(pick(rng, textures))
	mmi.material_override = make_material(inst, tex)
	if n_cells > 1:
		mmi.material_override.set_shader_parameter("grid", Vector2(maxi(cells.x, 1), maxi(cells.y, 1)))
		mmi.material_override.set_shader_parameter("instance_cells", true)
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var parts := []
	var d := direction.normalized()
	for i in count:
		var v := _cone(rng, d, deg_to_rad(cone_deg))
		v.y *= (1.0 - flat)
		v = v.normalized() * rng.randf_range(speed_min, speed_max)
		var o := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.3, 0.3), rng.randf_range(-1, 1)) * origin_radius
		parts.append({"p": origin + o, "v": v, "life": rng.randf_range(life_min, life), "heat": rng.randf_range(heat_min, heat_max),
			"delay": rng.randf() * delay_jitter, "phase": rng.randf() * TAU, "size": 1.0 + rng.randf_range(-size_jitter, size_jitter),
			"rot": rng.randf() * TAU, "rs": rng.randf_range(-1.0, 1.0)})
		if n_cells > 1:
			parts[i]["cell"] = float(rng.randi() % n_cells)
	if uses_gpu():
		mmi.free()
		return _build_gpu(inst, parts, tex)
	mmi.set_meta("parts", parts)
	mmi.set_meta("t", 0.0)
	if ribbon > 0.0:
		mmi.add_child(Ribbons.make(inst, self, ribbon_texture))
	return mmi


## Whether this build runs on the GPU (`gpu`, and what the GPU path cannot do yet).
func uses_gpu() -> bool:
	if gpu == "off" or ribbon > 0.0 or anchor_follow == "continuous" or not Gpu.supported():
		return false
	return gpu == "on" or count >= Gpu.GPU_AUTO_MIN


## The GPU path: one GPUParticles3D whose process shader (fx_sparks_gpu.gdshader) reads each piece's start from a data
## texture written from `parts`, the same pieces the CPU path would pose.
func _build_gpu(inst, parts: Array, tex: Texture2D) -> Node3D:
	var n := parts.size()
	var cols := clampi(n, 1, GPU_COLS)
	var bands := int(ceil(float(n) / cols))
	var data := PackedFloat32Array()
	data.resize(cols * bands * 4 * 4)
	data.fill(0.0)
	var span := 0.0
	for i in n:
		var s: Dictionary = parts[i]
		var x := i % cols
		var y0 := 4 * (i / cols)
		var p: Vector3 = s["p"]
		var v: Vector3 = s["v"]
		var rows := [[p.x, p.y, p.z, float(s["delay"])], [v.x, v.y, v.z, float(s["life"])],
			[float(s["heat"]), float(s["size"]), float(s["rot"]), float(s["rs"])], [float(s["phase"]), float(s.get("cell", 0.0)), 0.0, 0.0]]
		for r in 4:
			var at := ((y0 + r) * cols + x) * 4
			for c in 4:
				data[at + c] = rows[r][c]
		span = maxf(span, float(s["delay"]) + float(s["life"]))
	var img := Image.create_from_data(cols, bands * 4, false, Image.FORMAT_RGBAF, data.to_byte_array())
	var pm := ShaderMaterial.new()
	pm.shader = GPU_SHADER
	pm.set_shader_parameter("parts", ImageTexture.create_from_image(img))
	pm.set_shader_parameter("cols", cols)
	var sc: float = inst.scale_mul
	var n_cells := maxi(cells.x, 1) * maxi(cells.y, 1)
	for kv in [["sc", sc], ["gravity", gravity], ["drag", drag], ["bounce", bounce], ["friction", friction], ["floor_y", floor_y],
			["size", size], ["shrink", shrink], ["stretch", stretch], ["streak", 1.0 if orient == Orient.STREAK else 0.0],
			["spin_speed", spin_speed], ["spiral", spiral], ["spiral_radius", spiral_radius], ["n_cells", float(n_cells)],
			["cell_rate", cell_rate], ["attract", attract], ["attract_point", attract_point], ["attract_radius", attract_radius],
			["vortex", vortex], ["vortex_center", vortex_center], ["vortex_pull", vortex_pull], ["turbulence", turbulence],
			["turbulence_scale", turbulence_scale], ["turbulence_speed", turbulence_speed]]:
		pm.set_shader_parameter(kv[0], kv[1])
	var gp := GPUParticles3D.new()
	gp.amount = maxi(n, 1)
	gp.lifetime = span + 1.0  # one cycle covers every piece: the one-shot burst never wraps
	gp.one_shot = true
	gp.explosiveness = 1.0
	gp.randomness = 0.0
	gp.fixed_fps = 120
	gp.interpolate = false
	gp.fract_delta = false
	gp.speed_scale = 0.0  # time only moves through request_particles_process (update)
	gp.emitting = false
	gp.local_coords = true  # layer space, as the CPU path (its node stays where it was placed)
	gp.use_fixed_seed = true
	gp.visibility_aabb = AABB(Vector3(-30, -5, -30), Vector3(60, 25, 60))
	gp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	if orient == Orient.STREAK:
		gp.transform_align = GPUParticles3D.TRANSFORM_ALIGN_Z_BILLBOARD_Y_TO_VELOCITY
	else:
		gp.transform_align = GPUParticles3D.TRANSFORM_ALIGN_Z_BILLBOARD
	gp.process_material = pm
	var mat := make_material(inst, tex)
	if n_cells > 1:
		mat.set_shader_parameter("grid", Vector2(maxi(cells.x, 1), maxi(cells.y, 1)))
		mat.set_shader_parameter("instance_cells", true)
	var mesh: Mesh
	if orient == Orient.STREAK:
		mesh = _streak_quad()
	else:
		var q := QuadMesh.new()
		q.size = Vector2.ONE
		mesh = q
	mesh.surface_set_material(0, mat)
	gp.draw_pass_1 = mesh
	gp.set_meta("parts", parts)
	gp.set_meta("t", -1.0)
	gp.set_meta("mat", mat)
	return gp


## A unit quad whose texture runs along its Y axis: the GPU path's streaks are aligned with Y along the velocity, where
## the CPU path lays them along X (so the spark texture's head still points where the piece flies).
static func _streak_quad() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_normal(Vector3.BACK)
	for v in [Vector2(-0.5, -0.5), Vector2(0.5, -0.5), Vector2(0.5, 0.5), Vector2(-0.5, -0.5), Vector2(0.5, 0.5), Vector2(-0.5, 0.5)]:
		st.set_uv(Vector2(v.y + 0.5, 0.5 - v.x))
		st.add_vertex(Vector3(v.x, v.y, 0.0))
	return st.commit()


func _update_gpu(node: GPUParticles3D, t: float) -> void:
	var dt := 1.0 / 120.0
	var last: float = node.get_meta("t")
	if last < 0.0 or t < last - 0.000001:
		node.restart()
		node.speed_scale = 0.0
		node.emitting = true
		last = 0.0
	var steps := int(floor((t - last) / dt + 0.000001))
	if steps > 0:
		node.request_particles_process(steps * dt)
		last += steps * dt
	node.set_meta("t", last)
	(node.get_meta("mat") as ShaderMaterial).set_shader_parameter("fx_time", t)


## _cone with its two random numbers given (0..1): the spark field's CPU fallback draws them up front.
static func _cone_at(d: Vector3, ang: float, r1: float, r2: float) -> Vector3:
	var z := cos(ang) + r1 * (1.0 - cos(ang))
	var phi := r2 * TAU
	var r := sqrt(maxf(0.0, 1.0 - z * z))
	var local := Vector3(r * cos(phi), z, r * sin(phi))
	if d.is_equal_approx(Vector3.UP):
		return local
	if d.is_equal_approx(Vector3.DOWN):
		return -local
	return Basis(Quaternion(Vector3.UP, d)) * local


static func _cone(rng: RandomNumberGenerator, d: Vector3, ang: float) -> Vector3:
	var z := cos(ang) + rng.randf() * (1.0 - cos(ang))
	var phi := rng.randf() * TAU
	var r := sqrt(maxf(0.0, 1.0 - z * z))
	var local := Vector3(r * cos(phi), z, r * sin(phi))
	if d.is_equal_approx(Vector3.UP):
		return local
	if d.is_equal_approx(Vector3.DOWN):
		return -local
	return Basis(Quaternion(Vector3.UP, d)) * local


## One fixed sub-step of every piece. `contacts` (events()): each floor contact of a living piece is appended as
## [piece index, local time, position] (a piece resting on the floor does not count again).
func _step(parts: Array, dt: float, t: float, contacts = null) -> void:
	for i in parts.size():
		var s: Dictionary = parts[i]
		if t < float(s["delay"]):
			continue
		var v: Vector3 = s["v"]
		v.y -= gravity * dt
		if attract != 0.0 or vortex != 0.0 or vortex_pull != 0.0 or turbulence != 0.0:
			v += forces(s["p"], t) * dt
		v *= exp(-drag * dt)
		var p: Vector3 = s["p"] + v * dt
		var fy := floor_y + 0.03
		if contacts != null and p.y < fy and (s["p"] as Vector3).y >= fy and v.y < -0.5 \
				and t - float(s["delay"]) <= float(s["life"]):
			contacts.append([i, t, Vector3(p.x, floor_y, p.z)])
		if bounce > 0.0 and p.y < fy and v.y < 0.0:
			p.y = fy
			v.y = -v.y * bounce
			v.x *= 0.7
			v.z *= 0.7
			if friction > 0.0:
				v.x *= maxf(0.0, 1.0 - friction); v.z *= maxf(0.0, 1.0 - friction)
				if absf(v.y) < 0.9:
					v.y = 0.0
		s["v"] = v
		s["p"] = p


## The force fields' acceleration at `p` (layer space) at local time `t`.
func forces(p: Vector3, t: float) -> Vector3:
	var a := Vector3.ZERO
	if attract != 0.0:
		var d := attract_point - p
		var dist := d.length()
		if dist > 0.001:
			var k := 1.0 if attract_radius <= 0.0 else clampf(1.0 - dist / attract_radius, 0.0, 1.0)
			a += d / dist * attract * k
	if vortex != 0.0 or vortex_pull != 0.0:
		var r := p - vortex_center
		r.y = 0.0
		var dist := r.length()
		if dist > 0.001:
			var near := minf(1.0, dist / 0.15)  # no kick at the axis itself
			a += (Vector3.UP.cross(r) / dist * vortex - r / dist * vortex_pull) * near
	if turbulence != 0.0:
		a += curl(p, t, turbulence_scale, turbulence_speed) * turbulence
	return a


## Curl noise: the curl of a smooth periodic field, so it swirls without sources or sinks. Length about 1.
static func curl(p: Vector3, t: float, scale: float, speed: float) -> Vector3:
	var f := TAU / maxf(scale, 0.01)
	var x := p.x * f
	var y := p.y * f
	var z := p.z * f
	var w := t * speed * TAU
	var p1 := 1.7 + w; var p2 := 4.1 - w * 0.7; var p3 := 2.9 + w * 0.8
	var p4 := 0.3 - w; var p5 := 5.3 + w * 0.6; var p6 := 3.7 - w * 0.9
	# A = (sin(y+p1) cos(0.8z+p2), sin(z+p3) cos(0.9x+p4), sin(x+p5) cos(1.1y+p6)); curl A, divided by f
	var da3_dy := -sin(x + p5) * sin(1.1 * y + p6) * 1.1
	var da2_dz := cos(z + p3) * cos(0.9 * x + p4)
	var da1_dz := -sin(y + p1) * sin(0.8 * z + p2) * 0.8
	var da3_dx := cos(x + p5) * cos(1.1 * y + p6)
	var da2_dx := -sin(z + p3) * sin(0.9 * x + p4) * 0.9
	var da1_dy := cos(y + p1) * cos(0.8 * z + p2)
	return Vector3(da3_dy - da2_dz, da1_dz - da3_dx, da2_dx - da1_dy)


## A piece's offset from its simulated path at local time `lt` (the upward spiral), and that offset's velocity.
func _spiral(s: Dictionary, lt: float, L: float) -> Array:
	if spiral == 0.0:
		return [Vector3.ZERO, Vector3.ZERO]
	var a: float = float(s["phase"]) + spiral * lt
	var k := lt / L
	var rad := spiral_radius * (1.0 - 0.5 * k)
	return [Vector3(cos(a), 0, sin(a)) * rad, Vector3(-sin(a), 0, cos(a)) * spiral * rad]


## Events (fx_layer.gd): the pieces are simulated once more from their start, on a copy.
func events(inst, node: Node3D, kind: String) -> Array:
	var parts: Array = (node.get_meta("parts") as Array).duplicate(true)
	var sc: float = inst.scale_mul
	var out: Array = []
	var end := 0.0
	for s: Dictionary in parts:
		end = maxf(end, float(s["delay"]) + float(s["life"]))
	var dt := 1.0 / 120.0
	var contacts: Array = []
	var dead := {}
	var t := 0.0
	while t + dt <= end + dt:
		t += dt
		_step(parts, dt, t, contacts)
		if kind == "death":
			for i in parts.size():
				var s: Dictionary = parts[i]
				var L: float = s["life"]
				if not dead.has(i) and t - float(s["delay"]) >= L:
					dead[i] = true
					out.append({"t": t, "p": ((s["p"] as Vector3) + _spiral(s, L, L)[0]) * sc, "at": float(s["delay"])})
	if kind != "death":
		var seen := {}
		for c in contacts:
			if kind == "hit" and seen.has(c[0]):
				continue
			seen[c[0]] = true
			out.append({"t": c[1], "p": (c[2] as Vector3) * sc, "at": float(parts[c[0]]["delay"])})
	return out


func update(inst, node: Node3D, t: float) -> void:
	if node is GPUParticles3D:
		_update_gpu(node, t)
		return
	var mmi := node as MultiMeshInstance3D
	var mm := mmi.multimesh
	var parts: Array = mmi.get_meta("parts")
	var last: float = mmi.get_meta("t")
	var dt := 1.0 / 120.0
	var keep := int(ceil(ribbon * 120.0)) + 1
	while last + dt <= t:
		last += dt
		_step(parts, dt, last)
		if ribbon > 0.0:
			for s: Dictionary in parts:
				var plt: float = last - float(s["delay"])
				if plt >= 0.0 and plt <= float(s["life"]):
					Ribbons.record(s, (s["p"] as Vector3) + _spiral(s, plt, float(s["life"]))[0], keep)
	mmi.set_meta("t", last)
	var strips: Array = []
	var cam_pos: Vector3 = inst.camera.global_position
	var sc: float = inst.scale_mul
	(mmi.material_override as ShaderMaterial).set_shader_parameter("fx_time", t)
	for i in count:
		var s: Dictionary = parts[i]
		var lt: float = t - float(s["delay"])
		var L: float = s["life"]
		if lt < 0.0 or lt > L:
			mm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ONE * 0.0001), Vector3.ZERO))
			continue
		var k := lt / L
		var pos: Vector3 = s["p"]
		var vel: Vector3 = s["v"]
		if spiral != 0.0:
			var sp := _spiral(s, lt, L)
			pos += sp[0]
			vel += sp[1]
		var lp: Vector3 = pos * sc
		var bf: Transform3D = inst.birth_frame(self, node, float(s["delay"]), s)
		if bf != Transform3D.IDENTITY:  # anchor_follow continuous: a spark stays where it was born
			lp = bf * lp
			vel = bf.basis * vel
		var wp: Vector3 = node.global_transform * lp
		var to_cam := (cam_pos - wp).normalized()
		var sz: float = size * float(s["size"]) * sc * (1.0 - shrink * k)
		var b: Basis
		if orient == Orient.STREAK:
			var axis := vel.normalized() if vel.length() > 0.05 else Vector3.UP
			var side := axis.cross(to_cam).normalized()
			var nrm := axis.cross(side)
			var length := sz * (1.0 + stretch * vel.length() * 0.1)
			b = Basis(axis * length, side * sz, nrm)
		else:
			var right := Vector3.UP.cross(to_cam).normalized()
			var up := to_cam.cross(right)
			var rot: float = float(s["rot"]) + spin_speed * float(s["rs"]) * lt
			var r2 := right.rotated(to_cam, rot)
			var u2 := up.rotated(to_cam, rot)
			b = Basis(r2 * sz, u2 * sz, to_cam)
		mm.set_instance_transform(i, Transform3D(b, lp))
		if mm.use_custom_data:
			var nc := maxi(cells.x, 1) * maxi(cells.y, 1)
			mm.set_instance_custom_data(i, Color(fmod(float(s["cell"]) + floorf(lt * cell_rate), float(nc)), 0, 0, 0))
		mm.set_instance_color(i, Color(float(s["heat"]) * (1.0 - 0.3 * k), 1, 1, clampf((1.0 - k * k) * minf(1.0, lt * 30.0), 0.0, 1.0)))
		if ribbon > 0.0:
			var to_world: Transform3D = node.global_transform * bf
			var pts := PackedVector3Array([wp])
			for q in Ribbons.past(s, keep - 1):
				pts.append(to_world * (q * sc))
			strips.append({"pts": pts, "w": size * float(s["size"]) * sc * ribbon_width * 0.5, "heat": float(s["heat"]) * (1.0 - 0.3 * k),
				"a": clampf((1.0 - k * k) * minf(1.0, lt * 30.0), 0.0, 1.0)})
	if ribbon > 0.0:
		Ribbons.draw(mmi.get_node("Ribbons"), cam_pos, strips)
