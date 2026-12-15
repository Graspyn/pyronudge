extends SceneTree
## Engine tests of cause and effect (plan D, docs/cause-and-effect.md):
## - events between layers: a layer with `spawn_from` is not played on its own; a copy plays at each event of the layer
##   it names (a projectile's landing, sparks and chunks reaching the floor, where pieces die, a beam reaching its
##   target), `start` s after it, at most `spawn_max` copies, on the floor for ground marks, with pieces of a copy born
##   in the air landing on the real floor; copies chain (spawned from copies); a held frame is the same twice; adding
##   a spawned layer leaves every other layer's randomness as it was; no sound cue and no `start_at` for spawned layers;
## - ribbons: sparks and debris with `ribbon` draw one strip mesh, none without it;
## - force fields: attract pulls pieces in, vortex turns them counter-clockwise seen from above, curl noise has no
##   divergence; on the GPU spark field the attractor and the vortex field are there only when asked, and particles
##   ignore attractors unless their layer has forces;
## - beam: grows from source to target, the splash shows once it arrives, its `to` follows `anchor_to`, its events.
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_cause_effect.gd    exit code 0 = all passed

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const Sparks := preload("res://fx/layers/fx_sparks.gd")
const SoundCues := preload("res://fx/fx_sound.gd")
const Flare := preload("res://fx/layers/fx_flare.gd")

var fails := 0
var lib
var cam: Camera3D


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	lib = Lib.new()
	cam = Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 3, 12)
	var st = Stage.new()
	root.add_child(st)
	_test_projectile_handoff(st)
	_test_floor_events(st)
	_test_chains_and_randomness(st)
	_test_graph_rules()
	_test_ribbons(st)
	_test_forces(st)
	_test_beam(st)
	print("CAUSE AND EFFECT TEST ", "OK" if fails == 0 else "%d failed" % fails)
	quit(1 if fails > 0 else 0)


func _base() -> Dictionary:
	var g := Graph.load_file(ProjectSettings.globalize_path("res://player_default.fx.json"))
	g["length"] = 4.0
	g["style_pack"] = "realistic"
	return g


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


## The nodes of the spawned copies (each sits in its own placed node, a child of the instance).
func _copies(inst) -> Array:
	var out := []
	for pair in inst._nodes:
		var n: Node3D = pair[1]
		if n.get_parent() != inst:
			out.append(pair)
	return out


func _test_projectile_handoff(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "projectile", "id": "bolt", "from": [-2, 1, 0], "to": [1, 1.2, 0.5], "arc_height": 0.4, "start": 0.2, "life": 0.5},
		{"type": "flare", "spawn_from": "bolt", "offset": [0, 0, 0], "start": 0.05, "life": 0.2},
		{"type": "ground_mark", "spawn_from": "bolt", "life": 1.0}]
	var inst = _inst(st, g)
	var copies := _copies(inst)
	_check(inst._nodes.size() == 3 and copies.size() == 2, "projectile: the spawned layers play only as copies (%d nodes)" % inst._nodes.size())
	var fl = copies[0][0]
	_check(absf(fl.start - 0.75) < 0.0001, "projectile: the impact starts its own `start` after the landing (%.3f)" % fl.start)
	var at: Vector3 = (copies[0][1] as Node3D).get_parent().position
	_check(at.distance_to(Vector3(1, 1.2, 0.5)) < 0.001, "projectile: the impact is where the head lands (%s)" % at)
	var gm_at: Vector3 = (copies[1][1] as Node3D).get_parent().position
	_check(absf(gm_at.y) < 0.0001 and absf(gm_at.x - 1.0) < 0.001, "a spawned ground mark lies on the floor below the event")
	_at(inst, 0.7)
	_check(not (copies[0][1] as Node3D).visible, "the impact is hidden before its event")
	_at(inst, 0.8)
	_check((copies[0][1] as Node3D).visible, "the impact shows after its event")
	inst.queue_free()
	# the landing follows the target
	g["layers"] = [
		{"type": "projectile", "id": "bolt", "from": [0, 0, 0], "to": [0, 0, 0], "anchor": "hand_r", "anchor_to": "target:chest", "life": 0.4},
		{"type": "flare", "spawn_from": "bolt", "offset": [0, 0, 0], "life": 0.2}]
	inst = _inst(st, g)
	var chest: Vector3 = st.anchor_at("target:chest", 0.0).origin  # anchor_follow spawn: `to` is read at the start
	st.pose(0.0)
	var p: Vector3 = (_copies(inst)[0][1] as Node3D).get_parent().position
	_check(p.distance_to(chest) < 0.01, "projectile on anchors: the impact is where it lands, the target's chest (%.3f m off)" % p.distance_to(chest))
	inst.queue_free()


func _test_floor_events(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "sparks", "id": "hot", "count": 30, "origin": [0, 1.5, 0], "speed_min": 2, "speed_max": 4, "gravity": 9, "bounce": 0.4,
			"life_min": 1.4, "life": 1.5},
		{"type": "flare", "spawn_from": "hot", "spawn_on": "floor", "spawn_max": 5, "offset": [0, 0, 0], "life": 0.2},
		{"type": "flare", "spawn_from": "hot", "spawn_on": "death", "spawn_max": 40, "offset": [0, 0, 0], "life": 0.2},
		{"type": "debris", "id": "rocks", "count": 5, "origin": [0, 1.0, 0], "life": 1.5},
		{"type": "flare", "spawn_from": "rocks", "spawn_on": "hit", "offset": [0, 0, 0], "life": 0.2, "spawn_max": 20}]
	var inst = _inst(st, g)
	var floor_n := 0
	var death_n := 0
	var rock_n := 0
	var on_floor := true
	var t_prev := -1.0
	var sorted := true
	for pair in _copies(inst):
		var tpl_i: int = int(String((pair[1] as Node3D).get_parent().name).split("_")[0].trim_prefix("Spawned"))
		var pos: Vector3 = (pair[1] as Node3D).get_parent().position
		match tpl_i:
			1:
				floor_n += 1
				on_floor = on_floor and absf(pos.y) < 0.001
				sorted = sorted and pair[0].start >= t_prev
				t_prev = pair[0].start
			2:
				death_n += 1
			4:
				rock_n += 1
				on_floor = on_floor and absf(pos.y) < 0.001
	_check(floor_n == 5, "sparks: spawn_max caps the copies at floor contacts (%d)" % floor_n)
	_check(sorted, "sparks: copies spread over the events in time order")
	_check(death_n == 30, "sparks: one copy where each spark dies (%d)" % death_n)
	_check(rock_n == 5, "debris: one copy where each chunk first lands (%d)" % rock_n)
	_check(on_floor, "floor and hit events lie on the floor")
	inst.queue_free()


func _test_chains_and_randomness(st) -> void:
	var g := _base()
	var other := {"type": "sparks", "count": 12, "origin": [0, 1, 0]}
	g["layers"] = [{"type": "sparks", "count": 12, "origin": [0, 1, 0]}, other]
	var a = _inst(st, g)
	var pa: Array = (a._nodes[1][1] as Node3D).get_meta("parts")
	g["layers"] = [{"type": "sparks", "count": 12, "origin": [0, 1, 0]},
		{"type": "flare", "spawn_from": "x", "life": 0.2}, other]
	var b = _inst(st, g)
	var pb: Array = (b._nodes[1][1] as Node3D).get_meta("parts")
	var same := pa.size() == pb.size()
	for i in mini(pa.size(), pb.size()):
		same = same and (pa[i]["v"] as Vector3).is_equal_approx(pb[i]["v"])
	_check(same, "a spawned layer leaves the other layers' randomness as it was")
	a.queue_free()
	b.queue_free()
	# chain: a projectile spawns sparks in the air, their floor contacts spawn flares on the real floor
	g["layers"] = [
		{"type": "projectile", "id": "bolt", "from": [-2, 1.5, 0], "to": [0, 1.5, 0], "life": 0.3},
		{"type": "sparks", "id": "hot", "spawn_from": "bolt", "count": 20, "origin": [0, 0, 0], "speed_min": 1, "speed_max": 2,
			"gravity": 9, "life_min": 1.5, "life": 1.6},
		{"type": "flare", "spawn_from": "hot", "spawn_on": "floor", "spawn_max": 4, "offset": [0, 0, 0], "life": 0.2}]
	var c = _inst(st, g)
	var flares: Array = _copies(c).filter(func(p): return p[0] is Flare)
	_check(flares.size() == 4, "chain: copies spawn from copies (%d)" % flares.size())
	var low := true
	for f in flares:
		low = low and absf(((f[1] as Node3D).get_parent() as Node3D).position.y) < 0.001 and f[0].start > 0.3
	_check(low, "chain: sparks born in the air land on the real floor")
	# a held frame is the same twice
	var d = _inst(st, g)
	_at(c, 1.0)
	_at(d, 1.0)
	var sc: Array = _copies(c)
	var sd: Array = _copies(d)
	var held := sc.size() == sd.size()
	for i in mini(sc.size(), sd.size()):
		held = held and ((sc[i][1] as Node3D).get_parent() as Node3D).position.is_equal_approx(((sd[i][1] as Node3D).get_parent() as Node3D).position)
	_check(held, "a held frame with spawned copies is the same twice")
	c.queue_free()
	d.queue_free()


func _test_graph_rules() -> void:
	var g := _base()
	g["layers"] = [{"type": "projectile", "id": "bolt", "life": 0.3},
		{"type": "flare", "spawn_from": "bolt", "start_at": "impact", "start": 0.1}]
	var r: Dictionary = Stage.resolve_graph(g)["graph"]
	_check(not (r["layers"][1] as Dictionary).has("start_at") and absf(float(r["layers"][1]["start"]) - 0.1) < 0.0001,
		"a spawned layer's start counts from its event (start_at dropped)")
	var rec = Graph.to_recipe(r)
	var cues: Array = SoundCues.cues(rec.layers, 0.3, 1.0)
	_check(cues.size() == 2, "only the projectile has cues, the spawned layer none (%d)" % cues.size())
	var back := Graph.to_graph(rec)
	_check(str(back["layers"][0].get("id", "")) == "bolt" and str(back["layers"][1].get("spawn_from", "")) == "bolt"
		and not (back["layers"][1] as Dictionary).has("spawn_on"), "id and spawn_from are written back, defaults are not")


func _test_ribbons(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "sparks", "count": 10, "origin": [0, 1, 0], "life_min": 0.9, "life": 1.0, "ribbon": 0.2},
		{"type": "debris", "count": 4, "ribbon": 0.2, "life": 1.0},
		{"type": "sparks", "count": 10, "origin": [0, 1, 0]}]
	var inst = _inst(st, g)
	_at(inst, 0.5)
	var rb := (inst._nodes[0][1] as Node3D).get_node_or_null("Ribbons") as MeshInstance3D
	_check(rb != null and (rb.mesh as ArrayMesh).get_surface_count() == 1, "sparks with ribbon: one strip mesh")
	if rb != null and (rb.mesh as ArrayMesh).get_surface_count() == 1:
		var n: int = (rb.mesh as ArrayMesh).surface_get_arrays(0)[Mesh.ARRAY_VERTEX].size()
		_check(n == 10 * 8 * 2, "sparks with ribbon: 8 points a strip, two vertices each (%d)" % n)
	var rd := (inst._nodes[1][1] as Node3D).get_node_or_null("Ribbons") as MeshInstance3D
	_check(rd != null and (rd.mesh as ArrayMesh).get_surface_count() == 1, "debris with ribbon: one strip mesh")
	_check((inst._nodes[2][1] as Node3D).get_node_or_null("Ribbons") == null, "sparks without ribbon: no strips")
	inst.queue_free()


## Mean distance of the sparks to `p`, and their mean turning around the upright axis through the origin.
func _spin(inst, i: int, p: Vector3) -> Array:
	var parts: Array = (inst._nodes[i][1] as Node3D).get_meta("parts")
	var d := 0.0
	var l := 0.0
	for s: Dictionary in parts:
		d += (s["p"] as Vector3).distance_to(p)
		var r: Vector3 = s["p"]
		l += (Vector3(r.x, 0, r.z).cross(s["v"] as Vector3)).y
	return [d / parts.size(), l / parts.size()]


func _test_forces(st) -> void:
	var g := _base()
	var base := {"type": "sparks", "count": 20, "origin": [1.5, 1, 0], "origin_radius": 0.3, "speed_min": 0.1, "speed_max": 0.2,
		"gravity": 0, "drag": 0, "life_min": 1.9, "life": 2.0}
	var pull := base.duplicate(); pull["attract"] = 4.0; pull["attract_point"] = [0, 1, 0]
	var turn := base.duplicate(); turn["vortex"] = 4.0
	var noisy := base.duplicate(); noisy["turbulence"] = 3.0
	g["layers"] = [base, pull, turn, noisy]
	var inst = _inst(st, g)
	_at(inst, 0.6)
	var b0 := _spin(inst, 0, Vector3(0, 1, 0))
	var b1 := _spin(inst, 1, Vector3(0, 1, 0))
	var b2 := _spin(inst, 2, Vector3(0, 1, 0))
	_check(b1[0] < b0[0] - 0.3, "attract pulls the sparks in (%.2f m against %.2f)" % [b1[0], b0[0]])
	_check(b2[1] > 0.5 and absf(b0[1]) < 0.3, "vortex turns them counter-clockwise seen from above (%.2f)" % b2[1])
	var moved := false
	var p0: Array = (inst._nodes[0][1] as Node3D).get_meta("parts")
	var p3: Array = (inst._nodes[3][1] as Node3D).get_meta("parts")
	for i in p0.size():
		moved = moved or (p0[i]["p"] as Vector3).distance_to(p3[i]["p"]) > 0.05
	_check(moved, "turbulence moves the sparks off their paths")
	inst.queue_free()
	# curl noise has no divergence
	var worst := 0.0
	var h := 0.001
	for k in 20:
		var p := Vector3(sin(k * 1.3) * 2.0, cos(k * 0.7) + 1.0, sin(k * 2.1))
		var div := (Sparks.curl(p + Vector3(h, 0, 0), 0.3, 1.0, 0.5).x - Sparks.curl(p - Vector3(h, 0, 0), 0.3, 1.0, 0.5).x
			+ Sparks.curl(p + Vector3(0, h, 0), 0.3, 1.0, 0.5).y - Sparks.curl(p - Vector3(0, h, 0), 0.3, 1.0, 0.5).y
			+ Sparks.curl(p + Vector3(0, 0, h), 0.3, 1.0, 0.5).z - Sparks.curl(p - Vector3(0, 0, h), 0.3, 1.0, 0.5).z) / (2.0 * h)
		worst = maxf(worst, absf(div))
	_check(worst < 0.01, "curl noise has no divergence (%.4f)" % worst)
	# GPU spark field
	g["layers"] = [{"type": "spark_field", "count": 50, "attract": 5.0, "collide": false},
		{"type": "spark_field", "count": 50, "vortex": 3.0, "vortex_pull": 1.0, "collide": false},
		{"type": "spark_field", "count": 50, "collide": false}]
	inst = _inst(st, g)
	var f0 := inst._nodes[0][1] as GPUParticles3D
	var f1 := inst._nodes[1][1] as GPUParticles3D
	var f2 := inst._nodes[2][1] as GPUParticles3D
	_check(f0.get_node_or_null("Attract") is GPUParticlesAttractorSphere3D and is_equal_approx((f0.get_node("Attract") as GPUParticlesAttractorSphere3D).strength, 5.0),
		"spark field attract: a sphere attractor of that strength")
	var vf := f1.get_node_or_null("Vortex")
	var ring_at := vf.get_node_or_null("Turn0_0") as GPUParticlesAttractorSphere3D if vf != null else null
	_check(ring_at != null and vf.get_child_count() == 14 and vf.get_node_or_null("Pull0") != null,
		"spark field vortex: a ring of attractors that turn, and two that pull in (%d)" % (vf.get_child_count() if vf != null else 0))
	if ring_at != null:
		# the one on +x pushes along -z (counter-clockwise seen from above), as the sparks layer does
		_check(ring_at.position.x > 0.0 and absf(ring_at.directionality - 1.0) < 0.001 and (-ring_at.basis.z).is_equal_approx(Vector3(0, 0, -1)),
			"spark field vortex: ring_ats counter-clockwise seen from above")
	_check(f2.get_child_count() == 0 and not (f2.process_material as ParticleProcessMaterial).attractor_interaction_enabled
		and (f0.process_material as ParticleProcessMaterial).attractor_interaction_enabled,
		"spark field without forces: no attractor, ignores the others'")
	inst.queue_free()


func _test_beam(st) -> void:
	var g := _base()
	g["layers"] = [{"type": "beam", "id": "ray", "from": [-2, 1, 0], "to": [2, 1, 0], "grow": 0.2, "life": 1.0},
		{"type": "flare", "spawn_from": "ray", "offset": [0, 0, 0], "life": 0.2}]
	var inst = _inst(st, g)
	var beam: Node3D = inst._nodes[0][1]
	_at(inst, 0.1)
	var core := beam.get_node("Core") as MeshInstance3D
	var v: PackedVector3Array = (core.mesh as ArrayMesh).surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	var tip := -INF
	for p in v:
		tip = maxf(tip, p.x)
	_check(tip > -1.5 and tip < 1.9, "beam: on its way at 0.1 s (tip at x %.2f)" % tip)
	_check(not (beam.get_node("Splash") as Node3D).visible, "beam: no splash before it arrives")
	_at(inst, 0.5)
	v = (core.mesh as ArrayMesh).surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	tip = -INF
	for p in v:
		tip = maxf(tip, p.x)
	_check(absf(tip - 2.0) < 0.2, "beam: reaches the target (tip at x %.2f)" % tip)
	_check((beam.get_node("Splash") as Node3D).visible and (beam.get_node("Splash") as Node3D).global_position.distance_to(Vector3(2, 1, 0)) < 0.1,
		"beam: the splash shows where it lands")
	var rings := beam.get_node("Rings") as MultiMeshInstance3D
	_check(rings.multimesh.instance_count == 4, "beam: four rings by default")
	var cp: Array = _copies(inst)
	_check(cp.size() == 1 and absf(cp[0][0].start - 0.2) < 0.0001
		and ((cp[0][1] as Node3D).get_parent() as Node3D).position.distance_to(Vector3(2, 1, 0)) < 0.001, "beam: hit event where and when it arrives")
	inst.queue_free()
	g["layers"] = [{"type": "beam", "from": [0, 0, 0], "to": [0, 0, 0], "anchor": "hand_r", "anchor_to": "target:chest", "life": 1.0}]
	inst = _inst(st, g)
	_at(inst, 0.5)
	var chest: Vector3 = st.anchor_at("target:chest", 0.5).origin
	st.pose(0.5)
	_check((inst._nodes[0][1] as Node3D).get_node("Splash").global_position.distance_to(chest) < 0.15, "beam: `to` follows anchor_to")
	inst.queue_free()
