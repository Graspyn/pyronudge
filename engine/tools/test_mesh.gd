extends SceneTree
## Tests of the mesh layer and the material stack (docs/mesh-materials.md). Exit 0 = ok.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/test_mesh.gd

const Graph := preload("res://fx/fx_graph.gd")
const Meshes := preload("res://fx/fx_meshes.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Lib := preload("res://fx/fx_library.gd")
const Instance := preload("res://fx/fx_instance.gd")
const MeshLayer := preload("res://fx/layers/fx_mesh.gd")
const ShapeLayer := preload("res://fx/layers/fx_shape.gd")
const TrailLayer := preload("res://fx/layers/fx_trail.gd")

var fails := 0


func check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	# every built-in shape builds, has UVs and normals, and fits the unit size it promises
	for s in Meshes.SHAPES:
		var m := Meshes.build(s, 32, 8, -1.0, -1.0, -1.0, -1.0)
		check(m != null and m.get_surface_count() == 1, "shape %s builds" % s)
		var a := m.surface_get_arrays(0)
		check((a[Mesh.ARRAY_VERTEX] as PackedVector3Array).size() > 3, "shape %s has vertices" % s)
		check((a[Mesh.ARRAY_TEX_UV] as PackedVector2Array).size() == (a[Mesh.ARRAY_VERTEX] as PackedVector3Array).size(), "shape %s has UVs" % s)
		check((a[Mesh.ARRAY_NORMAL] as PackedVector3Array).size() == (a[Mesh.ARRAY_VERTEX] as PackedVector3Array).size(), "shape %s has normals" % s)
		var box := m.get_aabb()
		check(box.size.x <= 2.5 and box.size.y <= 2.5 and box.size.z <= 2.5, "shape %s is unit sized (%s)" % [s, box])
	check(Meshes.build("cone", 16, 4, -1.0, -1.0, -1.0, -1.0) == Meshes.build("cone", 16, 4, -1.0, -1.0, -1.0, -1.0), "shapes are cached")
	var torus := Meshes.build("torus", 32, 8, -1.0, 0.3, -1.0, -1.0).get_aabb()
	check(absf(torus.size.y - 0.6) < 0.01, "torus tube follows inner (%s)" % torus.size)
	var cone := Meshes.build("cone", 32, 4, -1.0, -1.0, -1.0, -1.0).get_aabb()
	check(absf(cone.size.y - 1.0) < 0.01 and absf(cone.size.x - 2.0) < 0.01, "cone: radius 1, height 1")
	var ring := Meshes.copies(Meshes.build("spike", 8, 2, -1.0, -1.0, -1.0, -1.0), 6, 2.0, 0.0, 1, Vector3(0.2, 1, 0.2))
	check(ring.get_aabb().size.x > 3.5 and ring.get_aabb().size.y <= 1.01, "copies sit on the ring, pieces scaled")

	# library meshes (engine/meshes) load from the .glb files, and a broken file is refused
	var lib = Lib.new()
	for n in ["lib_mesh_crystal_cluster", "lib_mesh_rock_shard", "lib_mesh_swirl_ribbon"]:
		var m: Mesh = lib.mesh(n)
		check(m != null and m.get_surface_count() > 0 and m.get_aabb().size.length() > 0.5, "library mesh %s loads" % n)
	check(not lib.add_mesh("asset:broken", PackedByteArray([1, 2, 3])), "a broken .glb is refused")
	var glb := FileAccess.get_file_as_bytes("res://meshes/lib_mesh_rock_shard.glb")
	check(lib.add_mesh("asset:shard", glb) and lib.mesh("asset:shard") != null, "add_mesh takes .glb bytes")

	# the stack: defaults, overrides, unknown names dropped, keys sampled
	var r := MatStack.resolve({"base": {"tex": "noise_fbm", "scale": [2, 3]}, "erode": {"edge": 0.1}, "nope": {}},
		{"base": {"tex": "slash", "scroll": [1, 0]}})
	check(r["base"]["tex"] == "noise_fbm" and r["base"]["scroll"] == Vector2(1, 0), "material wins over the host's values")
	check(r["base"]["scale"] == Vector2(2, 3) and r["erode"]["edge"] == 0.1 and r["fresnel"]["power"] == 2.0, "fields typed and defaulted")
	check(not r.has("nope"), "unknown groups are dropped")
	check(MatStack.resolve({"tint": {"vertex": 1}})["tint"]["amount"] == 1.0, "tint vertex 1 alone takes the mesh's colours fully")
	check(MatStack.resolve({"tint": {"vertex": 1, "amount": 0.4}})["tint"]["amount"] == 0.4 and MatStack.resolve({})["tint"]["amount"] == 0.0, "a given tint amount stays; no tint is off")
	var keys := [[0.0, 0.0], [0.5, 1.0], [1.0, 0.0]]
	check(is_equal_approx(MatStack.sample(keys, 0.25, -1.0), 0.5), "keys interpolate")
	check(is_equal_approx(MatStack.sample(keys, -1.0, -1.0), 0.0) and is_equal_approx(MatStack.sample(keys, 2.0, -1.0), 0.0), "keys hold outside")
	check(is_equal_approx(MatStack.sample([[0, 0], [1, 1, 2.0]], 0.5, 0.0), 0.75), "keys ease")
	var v = MatStack.sample([[0, [0, 0]], [1, [2, 4]]], 0.5, Vector2.ZERO)
	check(v is Array and is_equal_approx(v[0], 1.0) and is_equal_approx(v[1], 2.0), "vector keys")

	# a playing mesh layer: material made, keyed values reach the shader, pose grows and stretches
	var cam := Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 2, 8)
	var layer: Resource = MeshLayer.new()
	layer.shape = "cylinder"
	layer.life = 1.0
	layer.size = Vector3(1, 2, 1)
	layer.grow_from = 0.5
	layer.grow_to = 1.0
	layer.grow_ease = 1.0
	layer.stretch_from = Vector3(1, 0, 1)
	layer.stretch_to = Vector3(1, 1, 1)
	layer.stretch_ease = 1.0
	layer.material = {"base": {"tex": "noise_fbm"}, "erode": {"edge": 0.05}, "keys": {"erode.amount": [[0, 0], [1, 1]],
		"base.scroll": [[0, [0, 0]], [1, [0, -2]]]}}
	var rec := Graph.Recipe.new()
	rec.layers = [layer]
	rec.length = 1.0
	var inst = Instance.new()
	root.add_child(inst)
	inst.setup(lib, rec, lib.palettes["arcane"], cam, 1)
	var node: Node3D = inst._nodes[0][1]
	layer.update(inst, node, 0.5)
	var mi: MeshInstance3D = node.get_meta("mesh")
	var mat := mi.material_override as ShaderMaterial
	check(mat.shader == MatStack.SHADERS["mix"], "mesh layer draws with the material shader")
	check(is_equal_approx(float(mat.get_shader_parameter("erosion")), 0.5), "keyed erosion at half life")
	check((mat.get_shader_parameter("uv_scroll") as Vector2).is_equal_approx(Vector2(0, -1)), "keyed scroll at half life")
	check(is_equal_approx(float(mat.get_shader_parameter("burn_edge")), 0.05), "burn edge set")
	var b := mi.transform.basis
	check(is_equal_approx(b.x.length(), 0.75) and is_equal_approx(b.y.length(), 0.75), "grow and stretch at half life (%s)" % b)
	layer.update(inst, node, 1.0)
	check(is_equal_approx(float(mat.get_shader_parameter("erosion")), 1.0), "keyed erosion at the end")

	# shape and trail: an empty material keeps their own shaders (the 115 effects), a material switches to the stack
	var sh: Resource = ShapeLayer.new()
	var n1: Node3D = sh.build(inst)
	check((n1 as MeshInstance3D).material_override.shader == lib.shader_mix, "shape without material keeps its shader")
	sh.material = {"erode": {"edge": 0.05}}
	var n2: Node3D = sh.build(inst)
	check((n2 as MeshInstance3D).material_override.shader == MatStack.SHADERS["mix"], "shape with material uses the stack")
	sh.update(inst, n2, 0.25)
	check(is_equal_approx(float((n2 as MeshInstance3D).material_override.get_shader_parameter("erosion")), 0.0), "shape erosion_from drives the stack")
	var tr: Resource = TrailLayer.new()
	var t1: Node3D = tr.build(inst)
	check((t1.get_meta("core") as MeshInstance3D).material_override.shader == TrailLayer.SHADER_ADD, "trail without material keeps the ribbon shader")
	tr.material = {"distort": {"amount": 0.05}}
	var t2: Node3D = tr.build(inst)
	var tm := (t2.get_meta("core") as MeshInstance3D).material_override as ShaderMaterial
	check(tm.shader == MatStack.SHADERS["add"] and float(tm.get_shader_parameter("vertex_erosion")) == 1.0, "trail with material uses the stack")

	# the samples load as graphs, keep their mesh layers, and write back the same
	var dir := ProjectSettings.globalize_path("res://").path_join("../effects/samples/mesh")
	var files := DirAccess.get_files_at(dir)
	check(files.size() >= 7, "mesh samples present")
	for f in files:
		if not f.ends_with(".fx.json"):
			continue
		var g: Dictionary = Graph.load_file(dir.path_join(f))
		var rr: Resource = Graph.to_recipe(g)
		var meshes: Array = rr.layers.filter(func(l): return Graph.kind_of(l) == "mesh")
		check(meshes.size() > 0, "%s has mesh layers" % f)
		var back: Dictionary = Graph.to_graph(rr, {})
		check(JSON.stringify(back["layers"]) == JSON.stringify(Graph.to_graph(Graph.to_recipe(back), {})["layers"]), "%s round-trips" % f)
	print("MESH TEST ", "OK" if fails == 0 else "%d FAILED" % fails)
	quit(0 if fails == 0 else 1)
