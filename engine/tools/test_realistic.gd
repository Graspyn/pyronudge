extends SceneTree
## Engine tests of the realistic features (work package 32, step 2):
## - anchor_follow continuous: the layer follows the anchor, but sparks, debris chunks and projectile puffs already born
##   stay where they were born (world space); with spawn they all stay at the spawn frame anyway;
## - trail: the head of a trail on weapon_tip sits on the bone at three held times (within 1 cm), and the blade sweep
##   spans tip -> grip;
## - lightning2 (every mode), flare and trail (anchor, path, arc) build and play without errors, the samples under
##   effects/samples/realistic/ load, resolve and play to their end;
## - intensity 1 leaves a layer's material exactly as before; the glow pass is on only for style_pack realistic;
## - work package 33a: spark_field (count and web budget, path emission along the swing, ground collision box, sparks on
##   screen, a held frame draws the same picture twice), embers, ground_mark (flat on the floor below its anchor, glow
##   cools), light (format 0.1 energy curve unchanged, spot, colour, no shadows in Compatibility or the web player, at
##   most 4 lights per effect in the web player);
## - work package 33b: trail `fill: sheet` (one surface from the tip to the grip, thin copies on top, a plain ribbon
##   without `span_to`), the camera track (blend, ease, cut, orbit keeps its distance, anchors, start_at, shake repeatable
##   and dying out, no track = nothing to play), and the 12 realistic samples;
## - work package 80b: distort (ring grows and fades, ground ring lies flat, cone points along its direction, heat
##   stays, strength 0 at the end of its life, drawn before the other layers), spark_field motion streaks (core and
##   tail reach the draw material, 0 by default), smoke (puffs born over emit_time, drawn back to front, a held frame
##   the same twice, toon reaches the material), impact_frame (shows for its frames, chroma fades, hit-stop slows the
##   effect's clock and only while it lasts), grade (sets the environment's colour correction while it plays and puts
##   it back after its life and when the effect is removed).
## - simulated flipbooks: motion-vector blending and baked normals on smoke and sprites only when asked and when the
##   companion sheet exists; sparks with shape `cells` show one cell per particle and play on at `cell_rate`.
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_realistic.gd      exit code 0 = all passed
## (needs a real renderer: the headless dummy renderer keeps no MultiMesh transforms, so particle positions read 0)

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const Look := preload("res://fx/fx_look.gd")
const FxCamera := preload("res://fx/fx_camera.gd")

var fails := 0
var lib
var cam: Camera3D


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _inst(st, g: Dictionary):
	st.build(g)
	var inst = Instance.new()
	root.add_child(inst)
	inst.stage = st
	inst.setup(lib, Graph.to_recipe(Stage.resolve_graph(g)["graph"]), lib.palettes["lightning"], cam, 3)
	return inst


func _at(inst, t: float) -> void:
	inst.time = t
	inst._process(0.0)


func _run() -> void:
	lib = Lib.new()
	cam = Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 3, 12)
	var st = Stage.new()
	root.add_child(st)
	_test_world_space(st)
	_test_trail(st)
	_test_layers(st)
	_test_samples(st)
	_test_look()
	await _test_spark_field(st)
	_test_ground_mark(st)
	_test_light(st)
	_test_sheet(st)
	_test_camera(st)
	await _test_aaa_look(st)
	print("REALISTIC TEST ", "OK" if fails == 0 else "%d failed" % fails)
	quit(1 if fails > 0 else 0)


func _base() -> Dictionary:
	var g := Graph.load_file(ProjectSettings.globalize_path("res://player_default.fx.json"))
	g["length"] = 0.6
	return g


## World positions of the live pieces of a MultiMesh layer.
func _pieces(n: Node3D) -> Array:
	var out := []
	var mm := (n as MultiMeshInstance3D).multimesh
	for i in mm.instance_count:
		var xf := mm.get_instance_transform(i)
		if xf.basis.get_scale().x > 0.001:
			out.append(n.global_transform * xf.origin)
	return out


func _test_world_space(st) -> void:
	var g := _base()
	# pieces that do not move by themselves: any motion in the picture comes from the anchor
	var still := {"speed_min": 0.0, "speed_max": 0.0, "gravity": 0.0, "drag": 0.0, "life": 0.5, "life_min": 0.5, "count": 6}
	g["layers"] = [
		{"type": "sparks", "anchor": "weapon_tip", "anchor_follow": "continuous"}.merged(still),
		{"type": "sparks", "anchor": "weapon_tip", "anchor_follow": "continuous", "delay_jitter": 0.3}.merged(still),
		{"type": "debris", "anchor": "weapon_tip", "anchor_follow": "continuous", "speed_min": 0.0, "speed_max": 0.0,
			"gravity": 0.0, "life": 0.5, "count": 4, "origin": [0, 0, 0]},
		{"type": "projectile", "anchor": "weapon_tip", "anchor_follow": "continuous", "life": 0.5, "from": [0, 0, 0],
			"to": [0, 0, 0], "arc_height": 0.0, "puff_rate": 100.0, "puff_life": 0.5, "puff_jitter": 0.0},
	]
	var inst = _inst(st, g)
	_at(inst, 0.02)
	var first := [_pieces(inst._nodes[0][1]), [], _pieces(inst._nodes[2][1])]
	var tip0: Vector3 = st.anchor_at("weapon_tip", 0.02).origin
	_at(inst, 0.4)
	var tip1: Vector3 = st.anchor_at("weapon_tip", 0.4).origin
	_check(tip0.distance_to(tip1) > 0.3, "the weapon tip moves (%.2f m)" % tip0.distance_to(tip1))
	# the layer node follows the anchor ...
	_check((inst._nodes[0][1] as Node3D).global_position.distance_to(tip1) < 0.01, "sparks node follows weapon_tip")
	# ... but the sparks born at 0 stay where they were born
	var later: Array = _pieces(inst._nodes[0][1])
	_check(first[0].size() == 6 and later.size() == 6, "six sparks alive (%d, %d)" % [first[0].size(), later.size()])
	for i in mini(first[0].size(), later.size()):
		_check((first[0][i] as Vector3).distance_to(later[i]) < 0.001, "spark %d stays in world space (%.4f m)" % [i, (first[0][i] as Vector3).distance_to(later[i])])
	var chunks: Array = _pieces(inst._nodes[2][1])
	for i in mini(first[2].size(), chunks.size()):
		_check((first[2][i] as Vector3).distance_to(chunks[i]) < 0.001, "chunk %d stays in world space" % i)
	# sparks born later (delay_jitter) are born where the tip is at their birth: they spread along the tip's path
	var late: Array = _pieces(inst._nodes[1][1])
	var spread := 0.0
	for p in late:
		spread = maxf(spread, (p as Vector3).distance_to(late[0]))
	_check(spread > 0.1, "sparks born at different times sit along the tip's path (%.2f m)" % spread)
	# puffs: each sits where the tip was when it was born, not where the tip is now
	var puffs := (inst._nodes[3][1] as Node3D).get_node("Puffs") as MeshInstance3D
	_check(puffs.mesh != null, "puffs drawn")
	if puffs.mesh != null:
		var a := puffs.mesh.get_aabb()
		var size := (puffs.global_transform * a.end).distance_to(puffs.global_transform * a.position)
		_check(size > 0.3, "puffs spread along the tip's path (%.2f m)" % size)
	inst.queue_free()
	# the same layer with anchor_follow spawn is unchanged by the rule: all pieces at the spawn frame
	g["layers"] = [{"type": "sparks", "anchor": "weapon_tip"}.merged(still)]
	inst = _inst(st, g)
	_at(inst, 0.4)
	var spawn_tip: Vector3 = st.anchor_at("weapon_tip", 0.0).origin
	for p in _pieces(inst._nodes[0][1]):
		_check((p as Vector3).distance_to(spawn_tip) < 0.2, "spawn sparks at the spawn tip")
	inst.queue_free()


func _test_trail(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "trail", "life": 0.5}, {"type": "trail", "life": 0.5, "span_to": "weapon_grip", "span": 1.0}]
	var inst = _inst(st, g)
	var layer = inst._nodes[0][0]
	_check(str(layer.anchor) == "weapon_tip", "trail follows weapon_tip by default")
	for t in [0.1, 0.25, 0.45]:
		_at(inst, t)
		var tip: Vector3 = st.anchor_at("weapon_tip", t).origin
		var head: Vector3 = layer.point_at(inst, t)
		inst.restore_pose()
		_check(head.distance_to(tip) < 0.01, "trail head on weapon_tip at %.2f: %.4f m off" % [t, head.distance_to(tip)])
		var core := (inst._nodes[0][1] as Node3D).get_node("Core") as MeshInstance3D
		_check(core.mesh != null and core.mesh.get_surface_count() > 0, "trail mesh at %.2f" % t)
		var blade := (inst._nodes[1][1] as Node3D).get_node("Core") as MeshInstance3D
		if blade.mesh != null:
			var grip: Vector3 = st.anchor_at("weapon_grip", t).origin
			inst.restore_pose()
			var a := blade.mesh.get_aabb()
			var reach := (a.size).length()
			_check(reach >= tip.distance_to(grip) * 0.9, "blade sweep spans tip to grip at %.2f (%.2f m)" % [t, reach])
	# the trail's own pose sampling leaves the stage posed at the effect's time
	var before: Vector3 = st.anchor("weapon_tip").origin
	_check(before.distance_to(st.anchor_at("weapon_tip", 0.45).origin) < 1e-5, "stage pose restored after sampling")
	inst.queue_free()


func _test_layers(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "trail", "anchor": "none", "path": [[0, 1, 0], [1, 1.5, 0], [2, 1, 0]], "life": 0.5},
		{"type": "trail", "anchor": "none", "facing": "plane", "copies": 3, "life": 0.5},
		{"type": "lightning2", "mode": "path", "points": [[1, 1.5, 0]], "life": 0.5},
		{"type": "lightning2", "mode": "path", "anchor": "weapon_tip", "anchor_follow": "continuous", "anchor_to": "target:chest", "to": [0, 0, 0], "life": 0.5},
		{"type": "lightning2", "mode": "ring", "count": 5, "life": 0.5},
		{"type": "lightning2", "mode": "floor", "count": 6, "life": 0.5},
		{"type": "flare", "streak": 6.0, "life": 0.5},
	]
	var inst = _inst(st, g)
	for t in [0.05, 0.2, 0.45]:
		_at(inst, t)
		for i in inst._nodes.size():
			var n: Node3D = inst._nodes[i][1]
			var drawn := 0
			for c in n.get_children():
				if c is MeshInstance3D and (c as MeshInstance3D).mesh != null:
					drawn += 1
			_check(drawn > 0, "layer %d (%s) draws at %.2f" % [i, Graph.kind_of(inst._nodes[i][0]), t])
	# floor bolts lie on the ground
	var fl: MeshInstance3D = (inst._nodes[5][1] as Node3D).get_node("Core")
	var a := fl.mesh.get_aabb()
	_check(a.size.y < 0.05 and absf(a.position.y) < 0.1, "floor lightning lies on the ground (%s)" % a)
	inst.queue_free()
	# intensity 1 = the material as before; intensity multiplies brightness
	var l = Graph.KINDS["sprite"].new()
	var m: ShaderMaterial
	l.brightness = 1.3
	var inst2 = _inst(st, _base())
	m = l.make_material(inst2, lib.tex("glow"))
	_check(is_equal_approx(float(m.get_shader_parameter("brightness")), 1.3), "intensity 1 keeps brightness")
	l.intensity = 3.0
	m = l.make_material(inst2, lib.tex("glow"))
	_check(is_equal_approx(float(m.get_shader_parameter("brightness")), 3.9), "intensity multiplies brightness")
	inst2.queue_free()


func _test_samples(st) -> void:
	var dir := ProjectSettings.globalize_path("res://").path_join("../effects/samples/realistic").simplify_path()
	var n := 0
	for f in DirAccess.get_files_at(dir):
		if not f.ends_with(".fx.json"):
			continue
		var g := Graph.load_file(dir.path_join(f))
		_check(str(g.get("style_pack")) == "realistic", "%s is realistic" % f)
		var r: Dictionary = Stage.resolve_graph(g)
		_check((r["warnings"] as Array).is_empty(), "%s warnings %s" % [f, r["warnings"]])
		var inst = _inst(st, g)
		var t := 0.0
		while t <= float(g.get("length", 1.0)):
			_at(inst, t)
			t += 1.0 / 15.0
		inst.queue_free()
		n += 1
	_check(n >= 15, "fifteen realistic samples (%d)" % n)
	# stylized samples of package 80b (toon smoke, ...): load, resolve and play, in the stylized pack
	var sdir := dir.get_base_dir().path_join("stylized")
	var ns := 0
	for f in DirAccess.get_files_at(sdir):
		if not f.ends_with(".fx.json"):
			continue
		var g := Graph.load_file(sdir.path_join(f))
		_check(str(g.get("style_pack")) == "stylized-mobile", "%s is stylized" % f)
		_check((Stage.resolve_graph(g)["warnings"] as Array).is_empty(), "%s resolves without warnings" % f)
		var inst = _inst(st, g)
		var t := 0.0
		while t <= float(g.get("length", 1.0)):
			_at(inst, t)
			t += 1.0 / 15.0
		inst.queue_free()
		ns += 1
	_check(ns >= 1, "stylized samples (%d)" % ns)


func _test_look() -> void:
	var e := Environment.new()
	e.glow_enabled = false
	e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	Look.apply(e, {"style_pack": "stylized-mobile"})
	_check(not e.glow_enabled and e.tonemap_mode == Environment.TONE_MAPPER_LINEAR, "stylized: scene as built")
	Look.apply(e, {"style_pack": "realistic"})
	_check(e.glow_enabled, "realistic: glow on")
	Look.apply(e, {})
	_check(not e.glow_enabled and e.tonemap_mode == Environment.TONE_MAPPER_LINEAR, "back to the scene as built")


## Bright pixels of the root viewport after a few frames (GPU particles only show on screen: their positions stay on
## the GPU).
func _bright() -> Array:
	for i in 3:
		await process_frame
	await RenderingServer.frame_post_draw
	var img := root.get_texture().get_image()
	var n := 0
	for y in range(0, img.get_height(), 2):
		for x in range(0, img.get_width(), 2):
			if img.get_pixel(x, y).get_luminance() > 0.35:
				n += 1
	return [n, img]


func _test_spark_field(st) -> void:
	root.size = Vector2i(320, 240)
	cam.position = Vector3(-0.5, 1.4, 9.0)
	cam.fov = 40.0
	cam.look_at(Vector3(-0.5, 0.9, 0))
	var g := _base()
	g["length"] = 1.5
	g["layers"] = [{"type": "spark_field", "count": 9000, "anchor": "target:chest", "offset": [0, 0, 0], "life": 1.2}]
	var inst = _inst(st, g)
	var p := inst._nodes[0][1] as GPUParticles3D
	_check(p.amount == 9000, "spark field draws its count outside the web player (%d)" % p.amount)
	_check(p.has_node("Floor") and (p.get_node("Floor") as Node3D).global_position.y < -0.9, "spark field collides with the floor")
	_check(not p.local_coords, "sparks live in world space")
	inst.queue_free()
	Instance.web_preview = true
	inst = _inst(st, g)
	_check((inst._nodes[0][1] as GPUParticles3D).amount == 6000, "web player caps the count at the budget (%d)" % (inst._nodes[0][1] as GPUParticles3D).amount)
	inst.queue_free()
	Instance.web_preview = false
	# on screen, and a held frame is the same picture twice (time comes only from the layer's clock)
	var shots := []
	for k in 2:
		inst = _inst(st, g)
		_at(inst, 0.35)
		inst.set_process(false)
		var r: Array = await _bright()
		shots.append(r)
		inst.queue_free()
		await process_frame
	_check(int(shots[0][0]) > 40, "sparks on screen (%d bright samples)" % int(shots[0][0]))
	var same := true
	var a: Image = shots[0][1]
	var b: Image = shots[1][1]
	for y in range(0, a.get_height(), 3):
		for x in range(0, a.get_width(), 3):
			if not a.get_pixel(x, y).is_equal_approx(b.get_pixel(x, y)):
				same = false
	_check(same, "a held spark frame draws the same picture twice")
	# path emission: the points follow the weapon tip over the last part of the swing
	g["layers"] = [{"type": "spark_field", "emit": "path", "count": 500, "path_back": 0.3, "start": 0.4, "life": 0.6}]
	inst = _inst(st, g)
	var layer = inst._nodes[0][0]
	var pts: PackedVector3Array = layer.path_points(inst)
	_check(pts.size() >= 2 and pts[0].distance_to(pts[pts.size() - 1]) > 0.2, "path emission spans the swing (%d points)" % pts.size())
	var tip: Vector3 = st.anchor_at("weapon_tip", 0.4).origin
	inst.restore_pose()
	_check(pts.size() > 0 and pts[pts.size() - 1].distance_to(tip) < 0.01, "path ends at the tip at the layer's start")
	_at(inst, 0.5)
	var pm := (inst._nodes[0][1] as GPUParticles3D).process_material as ParticleProcessMaterial
	_check(pm.emission_shape == ParticleProcessMaterial.EMISSION_SHAPE_POINTS and pm.emission_point_count == pts.size(), "path sparks born on the path")
	inst.queue_free()
	# embers: soft camera-facing dots without collision
	g["layers"] = [{"type": "embers"}]
	inst = _inst(st, g)
	var e := inst._nodes[0][1] as GPUParticles3D
	var em := (e.draw_pass_1 as QuadMesh).material as ShaderMaterial
	_check(not e.has_node("Floor") and float(em.get_shader_parameter("billboard")) == 1.0 and float(em.get_shader_parameter("depth_fade")) > 0.0, "embers: soft dots, depth fade")
	_at(inst, 1.0)
	var r: Array = await _bright()
	_check(int(r[0]) > 5, "embers on screen (%d)" % int(r[0]))
	inst.queue_free()
	cam.position = Vector3(0, 3, 12)
	cam.fov = 75.0
	cam.rotation = Vector3.ZERO


func _test_ground_mark(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "ground_mark", "mark": "crack", "anchor": "weapon_tip", "life": 2.0, "cool_time": 0.8},
		{"type": "ground_mark", "mark": "rune", "random_rotation": false}]
	for k in Graph.KINDS["ground_mark"].KINDS:
		g["layers"].append({"type": "ground_mark", "mark": k})
	var inst = _inst(st, g)
	_at(inst, 0.1)
	var n: Node3D = inst._nodes[0][1]
	var tip: Vector3 = st.anchor_at("weapon_tip", 0.0).origin
	for key in ["Mark", "Glow"]:
		var mi := n.get_node(key) as MeshInstance3D
		var at := mi.global_position
		_check(absf(at.y - 0.012) < 0.002 and Vector2(at.x - tip.x, at.z - tip.z).length() < 0.01, "%s on the floor below the anchor (%s)" % [key, at])
		_check(absf(mi.global_transform.basis.y.normalized().y) > 0.999, "%s lies flat" % key)
	var glow := (n.get_node("Glow") as MeshInstance3D).material_override as ShaderMaterial
	var hot := float(glow.get_shader_parameter("alpha_mul"))
	var r_hot := float(glow.get_shader_parameter("ramp_hi"))
	_at(inst, 1.0)
	_check(float(glow.get_shader_parameter("alpha_mul")) < hot * 0.5 and float(glow.get_shader_parameter("ramp_hi")) < r_hot, "glow cools")
	_check(not (inst._nodes[1][1] as Node3D).has_node("Mark") and (inst._nodes[1][1] as Node3D).has_node("Glow"), "rune: glow only")
	for i in range(2, inst._nodes.size()):
		_check((inst._nodes[i][1] as Node3D).get_child_count() > 0, "mark kind %s builds" % inst._nodes[i][0].mark)
	inst.queue_free()


func _test_light(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "light", "life": 0.6}, {"type": "light", "kind": "spot", "aim": [0, -1, 0], "color": "ff8033", "life": 0.6},
		{"type": "light", "shadows": true, "life": 0.6}]
	var inst = _inst(st, g)
	var layer = inst._nodes[0][0]
	for t in [0.0, 0.01, 0.1, 0.3, 0.55]:
		_at(inst, t)
		var k: float = t / 0.6
		var want: float = 3.0 * (1.0 - layer.ease_k(k, 0.45)) * clampf(t / 0.02, 0.0, 1.0)  # format 0.1
		_check(is_equal_approx((inst._nodes[0][1] as Light3D).light_energy, want), "light energy at %.2f as before" % t)
	var spot := inst._nodes[1][1] as SpotLight3D
	_check(spot != null and spot.light_color.is_equal_approx(Color.html("ff8033")), "spot light with its own colour")
	_check(spot != null and (spot.global_transform.basis * Vector3.FORWARD).y < -0.99, "spot aims down")
	_check(not (inst._nodes[2][1] as Light3D).shadow_enabled, "no shadows in Compatibility")
	inst.queue_free()
	g["layers"] = []
	for i in 6:
		g["layers"].append({"type": "light", "shadows": true})
	Instance.web_preview = true
	inst = _inst(st, g)
	_check(inst._nodes.size() == 4, "web player: at most 4 lights (%d)" % inst._nodes.size())
	for pair in inst._nodes:
		_check(not (pair[1] as Light3D).shadow_enabled, "web player: no shadows")
	inst.queue_free()
	Instance.web_preview = false
	inst = _inst(st, g)
	_check(inst._nodes.size() == 6, "captures keep every light")
	inst.queue_free()


func _test_sheet(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "trail", "fill": "sheet", "span_to": "weapon_grip", "copies": 4, "window": 0.3, "life": 0.6},
		{"type": "trail", "fill": "sheet", "copies": 3, "life": 0.6}, {"type": "trail", "life": 0.6}]
	var inst = _inst(st, g)
	_at(inst, 0.4)
	var n: Node3D = inst._nodes[0][1]
	var core := n.get_node("Core") as MeshInstance3D
	_check(core.mesh != null, "sheet draws")
	if core.mesh != null:
		var box := n.global_transform * core.mesh.get_aabb()
		var tip: Vector3 = st.anchor_at("weapon_tip", 0.4).origin
		var grip: Vector3 = st.anchor_at("weapon_grip", 0.4).origin
		inst.restore_pose()
		var grown := box.grow(0.02)
		_check(grown.has_point(tip) and grown.has_point(grip), "sheet spans tip and grip (%s)" % box)
	var lines := n.get_node("Lines") as MeshInstance3D
	_check(lines.mesh != null and lines.mesh.get_surface_count() > 0, "sheet: copies drawn as lines on top")
	var plain: Node3D = inst._nodes[1][1]
	_check((plain.get_node("Lines") as MeshInstance3D).mesh == null and (plain.get_node("Core") as MeshInstance3D).mesh != null,
		"sheet without span_to draws as a ribbon")
	_check(not (inst._nodes[2][1] as Node3D).has_node("Lines"), "ribbon trail builds as before")
	inst.queue_free()


func _test_camera(st) -> void:
	_check(not FxCamera.has_track({}) and not FxCamera.has_track({"camera": {"keys": []}}), "no camera track")
	_check(FxCamera.sample(FxCamera.resolve({}), 0.5).is_empty(), "no track: nothing to play")
	var g := {"camera": {"keys": [{"t": 0, "position": [0, 2, 5], "target": [0, 1, 0], "fov": 40},
		{"t": 1, "position": [4, 2, 5], "target": [0, 1, 0], "fov": 60, "ease": "linear"}]}}
	var tr := FxCamera.resolve(g)
	var c := FxCamera.sample(tr, 0.5)
	_check((c["position"] as Vector3).is_equal_approx(Vector3(2, 2, 5)) and is_equal_approx(float(c["fov"]), 50.0), "linear blend (%s)" % c)
	_check((FxCamera.sample(tr, -1.0)["position"] as Vector3).is_equal_approx(Vector3(0, 2, 5)), "holds the first key before it")
	_check((FxCamera.sample(tr, 3.0)["position"] as Vector3).is_equal_approx(Vector3(4, 2, 5)), "holds the last key after it")
	g["camera"]["keys"][1]["ease"] = "inout"
	_check(float((FxCamera.sample(FxCamera.resolve(g), 0.25)["position"] as Vector3).x) < 1.0, "inout starts slow")
	g["camera"]["keys"][1]["cut"] = true
	_check((FxCamera.sample(FxCamera.resolve(g), 0.5)["position"] as Vector3).is_equal_approx(Vector3(0, 2, 5)), "cut: no blend")
	_check((FxCamera.sample(FxCamera.resolve(g), 1.0)["position"] as Vector3).is_equal_approx(Vector3(4, 2, 5)), "cut: jumps at the key")
	var orbit := {"camera": {"keys": [{"t": 0, "orbit": {"around": [0, 0, 0], "yaw": 0, "pitch": 0, "distance": 5}, "target": [0, 0, 0]},
		{"t": 1, "orbit": {"around": [0, 0, 0], "yaw": 90, "pitch": 0, "distance": 5}, "target": [0, 0, 0], "ease": "linear"}]}}
	var o := FxCamera.sample(FxCamera.resolve(orbit), 0.5)
	_check(absf((o["position"] as Vector3).length() - 5.0) < 1e-3, "orbit keys circle at their distance (%s)" % o["position"])
	_check((FxCamera.sample(FxCamera.resolve(orbit), 0.0)["position"] as Vector3).is_equal_approx(Vector3(0, 0, 5)), "yaw 0 looks along -z")
	# anchors are read at the key's time, start_at turns into seconds
	var base := _base()
	base["camera"] = {"keys": [{"t": 0.1, "start_at": "contact", "position": [0, 2, 6], "target": "weapon_tip"}],
		"shake": [{"t": 0, "start_at": "contact", "strength": 0.2, "decay": 6, "frequency": 18}]}
	st.build(base)
	var r := FxCamera.resolve(base)
	var want := Stage.start_of(Stage.resolve(base), float(base.get("impact", 0.0)), "contact", 0.1)
	_check(is_equal_approx(float(r["keys"][0]["t"]), want) and is_equal_approx(float(r["shake"][0]["t"]), want - 0.1), "start_at in seconds")
	var s := FxCamera.sample(r, want, st)
	var tip: Vector3 = st.anchor_at("weapon_tip", want).origin
	_check((s["target"] as Vector3).distance_to(tip) < 0.2 + 0.01, "looks at the anchor at the key's time")
	var sh := FxCamera.shake_at(r, want)
	_check(sh == FxCamera.shake_at(r, want) and sh.length() > 0.0, "shake is repeatable")
	_check(FxCamera.shake_at(r, want - 0.2) == Vector3.ZERO, "no shake before it starts")
	_check(sh.length() <= 0.2 * sqrt(3.0) and FxCamera.shake_at(r, want + 3.0).length() < 0.001, "shake bounded, dies out")


## Work package 80b: the distortion layer and the motion streaks of spark_field.
func _test_aaa_look(st) -> void:
	var g := _base()
	g["length"] = 1.0
	g["layers"] = [{"type": "distort", "life": 0.5, "size": 2.0, "size_from": 0.2},
		{"type": "distort", "facing": "ground", "life": 0.5},
		{"type": "distort", "shape": "cone", "direction": [0, 0, 1], "life": 0.5},
		{"type": "distort", "shape": "heat", "life": 0.5},
		{"type": "spark_field", "count": 50, "core": 1.0, "tail_fade": 0.8},
		{"type": "spark_field", "count": 50}]
	var inst = _inst(st, g)
	var ring = inst._nodes[0][0]
	_check(ring.priority == -3, "distort draws before the other layers")
	_check(is_equal_approx(ring.radius_at(0.0), 0.2) and is_equal_approx(ring.radius_at(0.5), 2.0), "ring grows from size_from to size")
	_check(ring.radius_at(0.1) > ring.radius_at(0.05), "ring keeps growing")
	_check(ring.envelope(0.0) == 0.0 and ring.envelope(0.05) > 0.5 and ring.envelope(0.5) < 0.001, "distort pops in and fades out")
	_check(is_equal_approx(inst._nodes[3][0].radius_at(0.4), inst._nodes[3][0].size), "heat keeps its size")
	_at(inst, 0.1)
	var m := ((inst._nodes[0][1] as Node3D).get_meta("mi") as MeshInstance3D).material_override as ShaderMaterial
	_check(float(m.get_shader_parameter("alpha_mul")) > 0.3, "ring bends at 0.1 s")
	var ground := (inst._nodes[1][1] as Node3D).get_meta("mi") as MeshInstance3D
	var ab := ground.mesh.get_aabb()
	_check(ab.size.y < 0.001 and ab.size.x > 0.1, "ground ring lies flat (%s)" % ab.size)
	var cone := (inst._nodes[2][1] as Node3D).get_meta("mi") as MeshInstance3D
	_check((cone.transform.basis.y.normalized() + Vector3(0, 0, 1)).length() < 0.001, "cone opens along its direction")
	_check(cone.transform.origin.z > 0.0, "cone sits in front of its apex")
	for i in [4, 5]:
		var pm := ((inst._nodes[i][1] as GPUParticles3D).draw_pass_1 as QuadMesh).material as ShaderMaterial
		var want: Array = [1.0, 0.8] if i == 4 else [0.0, 0.0]
		_check(is_equal_approx(float(pm.get_shader_parameter("core")), want[0]) and is_equal_approx(float(pm.get_shader_parameter("tail")), want[1]),
			"spark_field %d core and tail" % i)
	_at(inst, 0.6)
	_check(not (inst._nodes[0][1] as Node3D).visible, "distort hidden after its life")
	inst.queue_free()
	g["layers"] = [{"type": "smoke", "count": 10, "emit_time": 0.5, "puff_life": 1.0, "life": 1.6},
		{"type": "smoke", "emit": "ring", "count": 8, "outward": 2.0, "toon": true, "toon_steps": 2},
		{"type": "smoke", "emit": "column", "count": 6}]
	g["length"] = 1.6
	inst = _inst(st, g)
	_at(inst, 0.05)
	var sm := (inst._nodes[0][1] as Node3D).get_node("Smoke") as MeshInstance3D
	var early := sm.mesh.get_faces().size() / 6 if sm.mesh != null else 0
	_at(inst, 0.45)
	var mid := sm.mesh.get_faces().size() / 6 if sm.mesh != null else 0
	_check(early >= 1 and mid > early, "smoke puffs are born over emit_time (%d then %d)" % [early, mid])
	var faces := sm.mesh.get_faces()
	_at(inst, 0.45)
	_check(sm.mesh.get_faces() == faces, "a held smoke frame is the same twice")
	var cam_at := cam.global_position
	var far_first := true
	for i in range(0, faces.size() - 6, 6):
		var a := (faces[i] + faces[i + 1] + faces[i + 2]) / 3.0
		var b := (faces[i + 6] + faces[i + 7] + faces[i + 8]) / 3.0
		if a.distance_to(cam_at) + 0.3 < b.distance_to(cam_at):
			far_first = false
	_check(far_first, "smoke puffs draw back to front")
	var tm := ((inst._nodes[1][1] as Node3D).get_node("Smoke") as MeshInstance3D).material_override as ShaderMaterial
	_check(is_equal_approx(float(tm.get_shader_parameter("toon")), 2.0), "toon smoke: steps reach the material")
	var lm := sm.material_override as ShaderMaterial
	_check(float(lm.get_shader_parameter("toon")) == 0.0, "lit smoke: no toon by default")
	_at(inst, 1.55)
	_check(sm.mesh == null, "all puffs gone after their life")
	inst.queue_free()
	_test_sim_flipbooks(st)
	_test_impact_frame(st)
	await _test_grade(st)
	_test_dark_set(st)


## Simulated flipbooks (motion-vector blending, baked normals) and particle shape cells: on only when asked and only
## with the companion sheet; off, nothing reaches the material.
func _test_sim_flipbooks(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "smoke", "texture": "lib_sim_explosion", "count": 3, "motion": 1.0, "normal_map": 1.0},
		{"type": "smoke", "texture": "lib_sim_explosion", "count": 3},
		{"type": "smoke", "texture": "lib_fb_smoke_soft", "count": 3, "motion": 1.0, "normal_map": 1.0},
		{"type": "sprite", "textures": ["lib_sim_splash"], "grid": [8, 8], "frames": 64, "motion": 1.0},
		{"type": "sparks", "textures": ["lib_shape_rock"], "orient": 1, "count": 6, "cells": [4, 4], "cell_rate": 16.0, "life_min": 0.95, "gravity": 0.0},
		{"type": "sparks", "textures": ["spark"], "count": 6}]
	g["length"] = 1.0
	var inst = _inst(st, g)
	_at(inst, 0.3)
	var mat := func(i: int) -> ShaderMaterial:
		return ((inst._nodes[i][1] as Node3D).get_node("Smoke") as MeshInstance3D).material_override
	_check(_num(mat.call(0).get_shader_parameter("motion")) == 1.0 and mat.call(0).get_shader_parameter("mv_tex") != null,
		"sim smoke: motion sheet and strength reach the material")
	_check(_num(mat.call(0).get_shader_parameter("normal_map")) == 1.0, "sim smoke: baked normals on")
	_check(_num(mat.call(1).get_shader_parameter("motion")) == 0.0 and _num(mat.call(1).get_shader_parameter("normal_map")) == 0.0,
		"sim smoke: off by default")
	_check(_num(mat.call(2).get_shader_parameter("motion")) == 0.0, "smoke without a motion sheet: motion stays off")
	var sp := (inst._nodes[3][1] as Node3D).get_child(0) as MeshInstance3D
	_check(_num((sp.material_override as ShaderMaterial).get_shader_parameter("motion")) == 1.0 and sp.has_meta("smooth"),
		"sprite: motion blending on, played smooth")
	var rock := inst._nodes[4][1] as MultiMeshInstance3D
	_check(rock.multimesh.use_custom_data and bool((rock.material_override as ShaderMaterial).get_shader_parameter("instance_cells")),
		"sparks with cells: one cell per particle")
	var c0 := rock.multimesh.get_instance_custom_data(0).r
	_at(inst, 0.5)
	_check(rock.multimesh.get_instance_custom_data(0).r != c0, "sparks with cell_rate: the cells play on")
	_check(not (inst._nodes[5][1] as MultiMeshInstance3D).multimesh.use_custom_data, "sparks without cells: as before")
	inst.queue_free()



## A shader parameter as a number; an unset one (null) is 0.
static func _num(v) -> float:
	return 0.0 if v == null else float(v)

func _test_impact_frame(st) -> void:
	var g := _base()
	g["length"] = 1.0
	g["layers"] = [{"type": "impact_frame", "style": "ink", "frames": 2, "hitstop": 0.1, "hitstop_speed": 0.25, "start": 0.2},
		{"type": "impact_frame", "style": "chroma", "life": 0.4},
		{"type": "impact_frame", "style": "none", "hitstop": 0.05, "start": 0.6}]
	var inst = _inst(st, g)
	var ink = inst._nodes[0][0]
	# two shown frames (0.067 s on screen); its own hit-stop holds the clock at 0.25 for 0.1 s on screen, which covers
	# 0.025 s of effect time: the two frames are 0.0167 s of effect time
	_check(ink.amount(0.0) == 1.0 and ink.amount(0.016) == 1.0 and ink.amount(0.017) == 0.0 and ink.amount(0.06) == 0.0,
		"ink frame shows for two frames on screen, also under its own hit-stop")
	_check(ink.amount(-0.01) == 0.0, "no ink frame before its start")
	var ch = inst._nodes[1][0]
	_check(ch.amount(0.0) == 1.0 and ch.amount(0.2) < 0.6 and ch.amount(0.4) == 0.0, "chroma fades out")
	_check(not (inst._nodes[2][1] as Node3D).has_meta("mi"), "style none draws nothing")
	# hit-stop (spec 93c: `hitstop` is time on screen): at 0.2 the clock runs at 0.25 for 0.1 s on screen (10 steps of
	# 0.01, 0.025 s of effect time), at 0.6 at 0.05 for 0.05 s (5 steps, 0.0025 s); else at 1. To 0.5: 0.2 / 0.01 + 10
	# + 0.275 / 0.01 = about 58 steps
	Instance.fixed_step = 0.01
	inst.time = 0.0
	var steps := 0
	while inst.time < 0.5 and steps < 1000:
		inst._process(0.0)
		steps += 1
	_check(steps >= 56 and steps <= 60, "hit-stop holds the clock for its time on screen only (%d steps)" % steps)
	var t_hold := 0.0
	inst.time = 0.0
	inst._hold_next = 0
	steps = 0
	while inst.time < 1.0 and steps < 1000:
		var before: float = inst.time
		inst._process(0.0)
		if inst.time - before < 0.006:
			t_hold += 0.01
		steps += 1
	Instance.fixed_step = 0.0
	_check(absf(t_hold - 0.15) < 0.025, "both holds together last 0.15 s on screen (%.3f s)" % t_hold)
	_check(absf(inst.screen_time(0.0, 1.0) - (1.0 + 0.075 + 0.0475)) < 0.002,
		"screen_time counts each hold at its length on screen (%.4f)" % inst.screen_time(0.0, 1.0))
	# the forge's scoring captures play without hit-stop
	Instance.fixed_step = 0.01
	Instance.ignore_hitstop = true
	inst.time = 0.0
	steps = 0
	while inst.time < 0.5 and steps < 1000:
		inst._process(0.0)
		steps += 1
	Instance.ignore_hitstop = false
	Instance.fixed_step = 0.0
	_check(steps >= 49 and steps <= 51, "captures can play without hit-stop (%d steps)" % steps)
	_check(ink.hitstop_hold() == Vector2(0.1, 0.25), "the hold of an impact frame: its time on screen and speed")
	# a full freeze (speed 0) ends after its time on screen too
	var gz := _base()
	gz["length"] = 0.5
	gz["layers"] = [{"type": "impact_frame", "style": "none", "hitstop": 0.1, "hitstop_speed": 0.0, "start": 0.2}]
	var iz = _inst(st, gz)
	Instance.fixed_step = 1.0 / 30.0
	steps = 0
	while iz.time < 0.4 and steps < 100:
		iz._process(0.0)
		steps += 1
	Instance.fixed_step = 0.0
	_check(steps >= 15 and steps <= 16, "a frozen hold of 0.1 s is 3 frames at 30 fps (%d frames to 0.4 s, 12 or 13 without)" % steps)
	_check(is_equal_approx(iz.time, 0.4) or iz.time > 0.4, "the clock goes on after a full freeze")
	iz.queue_free()
	inst.queue_free()
	# the realistic burst: additive light at the contact for its frames, then a short dark vignette
	var gb := _base()
	gb["length"] = 1.0
	gb["layers"] = [{"type": "impact_frame", "style": "burst", "frames": 2, "vignette": 0.5, "vignette_time": 0.2,
		"life": 0.4}, {"type": "impact_frame", "style": "burst", "vignette": 0.0}]
	var ib = _inst(st, gb)
	var b = ib._nodes[0][0]
	var bn: Node3D = ib._nodes[0][1]
	_check(bn.has_meta("mi") and bn.has_meta("vig"), "burst builds the light and the vignette")
	_check(not (ib._nodes[1][1] as Node3D).has_meta("vig"), "vignette 0 builds no vignette")
	_check(b.amount(0.0) == 1.0 and b.amount(0.04) < 1.0 and b.amount(0.04) > 0.0 and b.amount(0.07) == 0.0,
		"burst is full on its first frame, down on the second, off after")
	_check(b.vignette_amount(0.05) == 0.0 and b.vignette_amount(0.0667 + 0.1) > 0.99 and b.vignette_amount(0.3) == 0.0,
		"vignette rises and falls after the burst")
	var bm := (bn.get_meta("mi") as MeshInstance3D).material_override as ShaderMaterial
	_check(bm.shader == b.SHADER_ADD, "burst adds light (not a flat wash)")
	ib.queue_free()


func _test_grade(st) -> void:
	var g := _base()
	g["length"] = 1.0
	g["layers"] = [{"type": "grade", "saturation": 0.0, "life": 0.5, "fade_in": 0.0, "fade_out": 0.0}]
	var e := Environment.new()
	cam.environment = e
	var inst = _inst(st, g)
	var layer = inst._nodes[0][0]
	var c: Color = layer.grade(Color(1, 0, 0), 1.0)
	_check(is_equal_approx(c.r, c.g) and is_equal_approx(c.g, c.b), "saturation 0 makes grey")
	_check(layer.grade(Color(0.3, 0.6, 0.9), 0.0).is_equal_approx(Color(0.3, 0.6, 0.9)), "blend 0 changes nothing")
	_at(inst, 0.1)
	_check(e.adjustment_enabled and e.adjustment_color_correction is Texture3D, "grade on while it plays")
	_at(inst, 0.7)
	_check(not e.adjustment_enabled and e.adjustment_color_correction == null, "grade back after its life")
	_at(inst, 0.1)
	_check(e.adjustment_enabled, "grade on again")
	inst.queue_free()
	await process_frame
	_check(not e.adjustment_enabled and e.adjustment_color_correction == null, "grade back when the effect is removed")
	cam.environment = null


## The dark set, the realistic figure, hero bolts and the capped colour split (review follow-ups of 80b).
func _test_dark_set(st) -> void:
	var g := _base()
	_check(Stage.resolve(g)["backdrop"] == "meadow", "a stylized graph keeps the meadow")
	g["style_pack"] = "realistic"
	_check(Stage.resolve(g)["backdrop"] == "dark" and Stage.resolve(g)["ground"] == "dark", "realistic defaults to the dark set")
	_check(Look.dark_set(g, "dark") and not Look.dark_set(g, "meadow"), "dark set only on the dark backdrop")
	g["stage"] = {"backdrop": "meadow"}
	_check(Stage.resolve(g)["backdrop"] == "meadow", "a given backdrop wins")
	g.erase("stage")
	st.build(g)
	var lit := 0
	for mi in st.find_children("*", "MeshInstance3D", true, false):
		var m := (mi as MeshInstance3D).material_override as StandardMaterial3D
		if m != null and m.diffuse_mode != BaseMaterial3D.DIFFUSE_TOON and m.rim_enabled:
			lit += 1
	_check(lit > 20, "the realistic figure is lit with a rim (%d parts)" % lit)
	g["style_pack"] = "stylized-mobile"
	st.build(g)
	var toon := true
	for mi in st.find_children("*", "MeshInstance3D", true, false):
		var m := (mi as MeshInstance3D).material_override as StandardMaterial3D
		if m != null and m.diffuse_mode != BaseMaterial3D.DIFFUSE_TOON and not _freed(mi):
			toon = false
	_check(toon, "the stylized figure stays toon")
	var gb := _base()
	gb["layers"] = [{"type": "lightning2", "hot": 0.3, "glow": 2.0, "life": 0.5},
		{"type": "lightning2", "life": 0.5},
		{"type": "impact_frame", "style": "chroma", "max_px": 1.0}]
	var inst = _inst(st, gb)
	_at(inst, 0.1)
	var hero: Node3D = inst._nodes[0][1]
	var plain: Node3D = inst._nodes[1][1]
	_check(hero.has_meta("glow") and hero.has_meta("hot") and (hero.get_meta("glow") as MeshInstance3D).mesh != null
		and (hero.get_meta("hot") as MeshInstance3D).mesh != null, "hero bolt draws its glow and hot core")
	_check(not plain.has_meta("glow") and not plain.has_meta("hot"), "a plain bolt draws no extra passes")
	var cm := ((inst._nodes[2][1] as Node3D).get_meta("mi") as MeshInstance3D).material_override as ShaderMaterial
	_check(is_equal_approx(float(cm.get_shader_parameter("max_px")), 1.0), "chroma split capped in pixels")
	inst.queue_free()
	# copy_jitter: the strands of a swirl band differ (0 keeps parallel copies)
	var gj := _base()
	gj["layers"] = [{"type": "trail", "anchor": "none", "copies": 6, "copy_spread": 0.05, "copy_jitter": 1.0, "life": 0.6},
		{"type": "trail", "anchor": "none", "copies": 6, "copy_spread": 0.05, "life": 0.6}]
	var ij = _inst(st, gj)
	_at(ij, 0.3)
	var mj := ((ij._nodes[0][1] as Node3D).get_meta("core") as MeshInstance3D).mesh
	var mp := ((ij._nodes[1][1] as Node3D).get_meta("core") as MeshInstance3D).mesh
	_check(mj != null and mp != null and mj.get_aabb() != mp.get_aabb(), "copy_jitter varies the strands")
	ij.queue_free()
	# flicker reaches the spark shader; tail_alpha keeps the trail's tail visible
	var gf := _base()
	gf["layers"] = [{"type": "embers", "flicker": 0.8, "flicker_rate": 30.0}, {"type": "embers"},
		{"type": "trail", "anchor": "none", "tail_alpha": 1.0, "life": 0.6}]
	var iff = _inst(st, gf)
	_at(iff, 0.3)
	var fm := _points_mat(iff._nodes[0][1])
	var fm0 := _points_mat(iff._nodes[1][1])
	_check(fm != null and is_equal_approx(float(fm.get_shader_parameter("flicker")), 0.8)
		and is_equal_approx(float(fm0.get_shader_parameter("flicker")), 0.0), "embers flicker only when asked")
	var tm := ((iff._nodes[2][1] as Node3D).get_meta("core") as MeshInstance3D).mesh as ArrayMesh
	var tail_a := 1.0
	if tm != null:
		var cols: PackedColorArray = tm.surface_get_arrays(0)[Mesh.ARRAY_COLOR]
		tail_a = cols[0].a
	_check(tm != null and tail_a > 0.5, "tail_alpha keeps the tail visible (%.2f)" % tail_a)
	iff.queue_free()


func _freed(n: Node) -> bool:
	while n != null:
		if n.is_queued_for_deletion():
			return true
		n = n.get_parent()
	return false


func _points_mat(n: Node3D) -> ShaderMaterial:
	var all: Array = [n]
	all.append_array(n.find_children("*", "GPUParticles3D", true, false))
	for c in all:
		if c is GPUParticles3D and (c as GPUParticles3D).draw_pass_1 is PrimitiveMesh:
			return ((c as GPUParticles3D).draw_pass_1 as PrimitiveMesh).material as ShaderMaterial
	return null
