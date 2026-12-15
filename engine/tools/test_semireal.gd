extends SceneTree
## Engine tests of the semi-real look (spec 92b):
## - chunk meshes: four variants of each kind, about a unit in radius, every face's normal pointing out of the chunk;
## - lit debris: `chunk` draws the four variants in one draw with the lit chunk material, `heat` cools to nothing over heat_time,
##   chunks still land (hit events for dust on landing), `chunk` none builds the old way;
## - lit ground decals: one plane with the decal shader, flat on the floor, the seam glow retreats as it cools and the
##   mark is eaten away (erosion) over the last `erode` share of its life;
## - six-way smoke: the light sheets reach the material only when asked (six_way or sheet_glow) and when they exist, and
##   leave the smoke material as it was otherwise; loops pick their frame per puff (UV2);
## - the 24 realistic exemplars build and play to their end.
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_semireal.gd      exit code 0 = all pass

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const Chunks := preload("res://fx/fx_lit_chunks.gd")

var _bad := 0
var lib
var cam: Camera3D


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


## A shader parameter as a number: one never set reads as its default (null here), taken as 0.
func _num(m: ShaderMaterial, p: String) -> float:
	var v = m.get_shader_parameter(p)
	return 0.0 if v == null else float(v)


func _init() -> void:
	_run.call_deferred()


func _base() -> Dictionary:
	var g := Graph.load_file(ProjectSettings.globalize_path("res://player_default.fx.json"))
	g["length"] = 0.6
	return g


func _inst(st, g: Dictionary, palette := "fire"):
	st.build(g)
	var inst = Instance.new()
	root.add_child(inst)
	inst.stage = st
	inst.setup(lib, Graph.to_recipe(Stage.resolve_graph(g)["graph"]), lib.palettes[palette], cam, 3)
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
	_test_chunk_meshes()
	_test_debris(st)
	_test_decals(st)
	_test_smoke(st)
	_test_exemplars(st)
	print("semi-real tests: %s" % ("all passed" if _bad == 0 else "%d failed" % _bad))
	quit(1 if _bad > 0 else 0)


func _test_chunk_meshes() -> void:
	for kind in Chunks.KINDS:
		var ms: Array = Chunks.meshes(kind)
		_check(ms.size() == Chunks.VARIANTS and Chunks.meshes(kind)[0] == ms[0], "%s: %d cached variants" % [kind, ms.size()])
		var outward := true
		var sizes := []
		for m: ArrayMesh in ms:
			var arr := m.surface_get_arrays(0)
			var v: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
			var n: PackedVector3Array = arr[Mesh.ARRAY_NORMAL]
			sizes.append(m.get_aabb().size.length())
			for i in range(0, v.size(), 3):
				var c := (v[i] + v[i + 1] + v[i + 2]) / 3.0
				# the face normal points away from the mesh's centre, and the winding agrees with it
				var w := (v[i + 2] - v[i]).cross(v[i + 1] - v[i])
				outward = outward and n[i].dot(c) >= -1e-4 and w.dot(n[i]) >= -1e-6
		_check(outward, "%s: every face faces out" % kind)
		_check(sizes.all(func(s): return s > 0.6 and s < 3.0), "%s: about a unit in radius (box diagonal %s)" % [kind, sizes])
	var a: ArrayMesh = Chunks.meshes("rock")[0]
	var b: ArrayMesh = Chunks.meshes("rock")[1]
	_check(a.surface_get_arrays(0)[Mesh.ARRAY_VERTEX] != b.surface_get_arrays(0)[Mesh.ARRAY_VERTEX], "variants differ")


func _test_debris(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "debris", "id": "rocks", "chunk": "rock", "heat": 2.0, "heat_time": 0.5, "count": 10,
			"origin": [0, 1.0, 0], "life": 1.5},
		{"type": "flare", "spawn_from": "rocks", "spawn_on": "hit", "offset": [0, 0, 0], "life": 0.2, "spawn_max": 20},
		{"type": "debris", "count": 6, "origin": [0, 1.0, 0], "life": 1.5}]
	var inst = _inst(st, g)
	var n := inst._nodes[0][1] as MultiMeshInstance3D
	var mm0 := n.multimesh
	_check(n.get_child_count() == 0 and mm0.mesh == Chunks.combined("rock") and mm0.instance_count == 10,
		"chunk: one draw of the combined variants, one instance per chunk (%d children)" % n.get_child_count())
	var cm := n.material_override as ShaderMaterial
	_check(cm != null and cm.shader.resource_path.ends_with("fx_lit_chunk.gdshader"), "chunk: lit chunk material")
	var picks := {}
	for i in mm0.instance_count:
		picks[int(mm0.get_instance_custom_data(i).r)] = true
	_check(mm0.use_custom_data and picks.size() == Chunks.VARIANTS and cm.get_shader_parameter("pick_variant") == true,
		"chunk: the chunks show all four variants (%s)" % [picks.keys()])
	var cv := (Chunks.combined("rock").surface_get_arrays(0)[Mesh.ARRAY_VERTEX] as PackedVector3Array).size()
	var sv := 0
	for m: ArrayMesh in Chunks.meshes("rock"):
		sv += (m.surface_get_arrays(0)[Mesh.ARRAY_VERTEX] as PackedVector3Array).size()
	_check(cv == sv, "chunk: the combined mesh holds every variant (%d of %d vertices)" % [cv, sv])
	_at(inst, 0.0)
	var h0 := float(cm.get_shader_parameter("heat"))
	_at(inst, 0.25)
	var h1 := float(cm.get_shader_parameter("heat"))
	_at(inst, 0.6)
	var h2 := float(cm.get_shader_parameter("heat"))
	_check(h0 > h1 and h1 > 0.0 and h2 == 0.0, "heat cools to nothing over heat_time (%.2f %.2f %.2f)" % [h0, h1, h2])
	_at(inst, 0.3)
	var live := 0
	for i in mm0.instance_count:
		if mm0.get_instance_transform(i).basis.get_scale().x > 0.001:
			live += 1
	_check(live == 10, "every chunk is drawn once (%d)" % live)
	var hits := 0
	for c in inst.get_children():
		if String(c.name).begins_with("Spawned1"):
			hits += 1
	_check(hits == 10, "chunks land: a hit event for each, for dust on landing (%d)" % hits)
	var old := inst._nodes[1][1] as MultiMeshInstance3D  # the spawned layer has no node of its own
	_check(old.get_child_count() == 0 and old.material_override is StandardMaterial3D, "chunk none builds as before")
	inst.queue_free()
	# chunk with a glb: the file's pieces take the lit chunk material instead of the built-in variants
	g["layers"] = [{"type": "debris", "chunk": "rock", "heat": 1.0, "glb": "lib_mesh_rock_shard", "count": 6,
		"origin": [0, 1.0, 0], "life": 1.0}]
	inst = _inst(st, g)
	var gn := inst._nodes[0][1] as MultiMeshInstance3D
	var gm := gn.material_override as ShaderMaterial
	var lit_pieces: bool = gm != null and gm.shader.resource_path.ends_with("fx_lit_chunk.gdshader") \
		and gm.get_shader_parameter("pick_variant") != true and not gn.multimesh.use_custom_data
	for c in gn.get_children():
		lit_pieces = lit_pieces and (c as GeometryInstance3D).material_override == gm
	_check(lit_pieces and gn.multimesh.mesh != Chunks.combined("rock"),
		"chunk with glb: the glb's pieces with the lit chunk material (%d pieces)" % int(gn.get_meta("pieces", 1)))
	inst.queue_free()


func _test_decals(st) -> void:
	var g := _base()
	g["length"] = 2.0
	g["layers"] = []
	for k in ["molten", "burn", "frost_pool", "poison_pool", "blood_pool"]:
		g["layers"].append({"type": "ground_mark", "mark": k, "offset": [0.5, 1.0, 0], "life": 2.0, "cool_time": 1.0,
			"erode": 0.4, "fade_in": 0.1})
	var inst = _inst(st, g)
	var flat := true
	var lit := true
	for pair in inst._nodes:
		var node: Node3D = pair[1]
		lit = lit and node.has_meta("decal")
	_check(lit, "lit marks build one decal plane each")
	_at(inst, 0.5)
	for pair in inst._nodes:
		var d: MeshInstance3D = (pair[1] as Node3D).get_meta("decal")
		var up := d.global_transform.basis.y.normalized()
		flat = flat and up.dot(Vector3.UP) > 0.999 and absf(d.global_position.y) < 0.05
	_check(flat, "flat on the floor below the layer's point")
	var molten := ((inst._nodes[0][1] as Node3D).get_meta("decal") as MeshInstance3D).material_override as ShaderMaterial
	_check(molten.shader.resource_path.ends_with("fx_decal.gdshader") and molten.get_shader_parameter("main_tex") != null,
		"decal shader with its packed texture")
	_at(inst, 0.05)
	var s0 := float(molten.get_shader_parameter("seam"))
	var g0 := float(molten.get_shader_parameter("glow_hi"))
	_at(inst, 1.0)
	var s1 := float(molten.get_shader_parameter("seam"))
	var g1 := float(molten.get_shader_parameter("glow_hi"))
	_check(s1 < s0 and g1 <= g0, "cooling: the glow retreats into the seams (%.2f -> %.2f)" % [s0, s1])
	_check(float(molten.get_shader_parameter("erosion")) == 0.0, "not eroded in the middle of its life")
	var a1 := float(molten.get_shader_parameter("alpha_mul"))
	_at(inst, 1.9)
	var e := float(molten.get_shader_parameter("erosion"))
	_check(e > 0.7 and is_equal_approx(float(molten.get_shader_parameter("alpha_mul")), a1), "eaten away at the end, not faded (%.2f)" % e)
	var blood := ((inst._nodes[4][1] as Node3D).get_meta("decal") as MeshInstance3D).material_override as ShaderMaterial
	_check(float(blood.get_shader_parameter("glow")) == 0.0, "a blood pool does not glow")
	inst.queue_free()
	# the older marks keep their two passes
	g["layers"] = [{"type": "ground_mark", "mark": "scorch"}]
	inst = _inst(st, g)
	var node: Node3D = inst._nodes[0][1]
	_check(not node.has_meta("decal") and node.has_meta("base"), "scorch builds as before")
	inst.queue_free()


func _test_smoke(st) -> void:
	var g := _base()
	g["length"] = 1.0
	var common := {"type": "smoke", "count": 4, "puff_life": 0.8, "life": 0.9}
	g["layers"] = [common.merged({"texture": "lib_lit_smoke_puff", "six_way": 1}),
		common.merged({"texture": "lib_lit_smoke_puff"}),
		common.merged({"texture": "lib_sim_smoke_puff", "six_way": 1}),
		common.merged({"texture": "lib_lit_fire_loop", "sheet_glow": 1.5, "loop_cycles": 1.0})]
	var inst = _inst(st, g)
	_at(inst, 0.4)
	var mats := []
	for pair in inst._nodes:
		mats.append(((pair[1] as Node3D).get_node("Smoke") as MeshInstance3D).material_override as ShaderMaterial)
	var has_lit: bool = lib.has_tex("lib_lit_smoke_puff_6a")
	_check(has_lit, "the lit library set is in engine/tex")
	_check(mats[0].get_shader_parameter("six_a_tex") != null and _num(mats[0], "six_way") == 1.0,
		"six_way: the light sheets reach the material")
	_check(mats[1].get_shader_parameter("six_a_tex") == null and _num(mats[1], "six_way") == 0.0,
		"without six_way the smoke is drawn as before")
	_check(mats[2].get_shader_parameter("six_a_tex") == null and _num(mats[2], "six_way") == 0.0,
		"no light sheets for the texture: drawn as before")
	_check(_num(mats[3], "sheet_glow") == 1.5 and mats[3].get_shader_parameter("six_a_tex") != null,
		"sheet_glow alone brings the sheets (emission in 6a's alpha)")
	_check(_num(mats[3], "exact_frame") > 0.0 and _num(mats[0], "exact_frame") > 0.0,
		"lit and looping smoke pick their frame per puff")
	inst.queue_free()


func _test_exemplars(st) -> void:
	var dir := ProjectSettings.globalize_path("res://").path_join("../effects/exemplars/realistic")
	var names := Array(DirAccess.get_files_at(dir)).filter(func(f): return f.ends_with(".fx.json"))
	_check(names.size() == 24, "24 realistic exemplars (%d)" % names.size())
	var bad := []
	for f in names:
		var g := Graph.load_file(dir.path_join(f))
		var inst = _inst(st, g, str(g.get("palette", "fire")))
		var length := float(g.get("length", 2.0))
		for k in 5:
			_at(inst, length * k / 4.0)
		# (copies spawned at events add nodes of their own)
		if inst._nodes.size() < (g["layers"] as Array).filter(func(l): return not l.has("spawn_from")).size():
			bad.append(f)
		inst.queue_free()
	_check(bad.is_empty(), "every realistic exemplar builds all its layers and plays to its end %s" % [bad])
