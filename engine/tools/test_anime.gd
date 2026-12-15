extends SceneTree
## Tests of the anime look (spec 92a, docs/anime-look.md): the cel group of the material stack, the crescent slash,
## glint and glyph layers, the anime exemplars and the element presets. Exit 0 = ok.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/test_anime.gd

const Graph := preload("res://fx/fx_graph.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Lib := preload("res://fx/fx_library.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Slash := preload("res://fx/layers/fx_slash.gd")
const Glint := preload("res://fx/layers/fx_glint.gd")
const Glyph := preload("res://fx/layers/fx_glyph.gd")
const MeshLayer := preload("res://fx/layers/fx_mesh.gd")
const Blob := preload("res://fx/layers/fx_blob3d.gd")
const Smoke := preload("res://fx/layers/fx_smoke.gd")

const ELEMENTS := ["fire", "water", "ice", "lightning", "wind", "earth", "nature"]

var fails := 0
var checks := 0


func check(ok: bool, what: String) -> void:
	checks += 1
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


## The first ShaderMaterial in a layer's node tree.
func _mat(n: Node) -> ShaderMaterial:
	if n is GeometryInstance3D and (n as GeometryInstance3D).material_override is ShaderMaterial:
		return (n as GeometryInstance3D).material_override
	for c in n.get_children():
		var m := _mat(c)
		if m != null:
			return m
	return null


func _inst(lib, layers: Array, cam: Camera3D, palette := "anime_fire") -> Node:
	var rec := Graph.Recipe.new()
	rec.layers.assign(layers)
	rec.length = 2.0
	var inst = Instance.new()
	root.add_child(inst)
	inst.setup(lib, rec, lib.palettes[palette], cam, 3)
	return inst


func _run() -> void:
	var lib = Lib.new()
	var cam := Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 1.5, 5)

	# the cel group: off unless steps are set; the light is a vec3 (also from a JSON array)
	check(MatStack.cel_uniforms({}).is_empty() and MatStack.cel_uniforms({"steps": 0, "rim": 0.4}).is_empty(), "cel is off without steps")
	var cu: Dictionary = MatStack.cel_uniforms({"steps": 3, "rim": 0.3, "light": [0, 1, 0]})
	check(float(cu.get("cel_steps", 0)) == 3.0 and float(cu.get("cel_rim", 0)) == 0.3, "cel uniforms carry steps and rim")
	check(cu.get("cel_light") is Vector3 and (cu["cel_light"] as Vector3).is_equal_approx(Vector3.UP), "the cel light reads as a vec3")
	var r := MatStack.resolve({"cel": {"steps": 2}}, {})
	check(r["cel"]["steps"] == 2.0 and r["cel"]["light"] is Vector3, "the stack resolves cel with its defaults")

	# cel on the volumes: mesh (material.cel), blob3d and smoke set the uniforms; without cel they stay as they were
	var mesh: Resource = MeshLayer.new()
	mesh.shape = "sphere"
	mesh.material = {"cel": {"steps": 3, "rim": 0.3, "core": 0.25}}
	var blob: Resource = Blob.new()
	blob.cel = {"steps": 3, "outline": 0.1}
	var smoke: Resource = Smoke.new()
	smoke.cel = {"steps": 3}
	var plain_blob: Resource = Blob.new()
	var plain_smoke: Resource = Smoke.new()
	var inst = _inst(lib, [mesh, blob, smoke, plain_blob, plain_smoke], cam)
	var mm := _mat(inst._nodes[0][1])
	check(mm != null and float(mm.get_shader_parameter("cel_steps")) == 3.0, "mesh: material.cel steps the shading")
	check(float(_mat(inst._nodes[1][1]).get_shader_parameter("cel_steps")) == 3.0, "blob3d: cel steps the shading")
	check(float(_mat(inst._nodes[2][1]).get_shader_parameter("cel_steps")) == 3.0, "smoke: cel steps the shading")
	var pb = _mat(inst._nodes[3][1]).get_shader_parameter("cel_steps")
	check(pb == null or float(pb) == 0.0, "blob3d without cel keeps its three fixed bands")
	var ps = _mat(inst._nodes[4][1]).get_shader_parameter("cel_steps")
	check(ps == null or float(ps) == 0.0, "smoke without cel keeps its look")
	inst.queue_free()

	# the slash: head races out, holds, the tail erodes to the head; a flurry staggers its copies
	var sl: Resource = Slash.new()
	sl.life = 0.5
	sl.count = 3
	sl.count_delay = 0.05
	sl.cross = 0.5
	var t0: Array = sl.timing(0.0, 0)
	var t1: Array = sl.timing(sl.sweep_in * sl.life, 0)
	var t2: Array = sl.timing(sl.life, 0)
	check(absf(float(t0[0])) < 0.001, "the head starts at the tail end (%.3f)" % t0[0])
	check(float(t1[0]) > 1.0, "the head has crossed the arc after sweep_in (%.3f)" % t1[0])
	check(float(t1[1]) < float(t1[0]) and float(t2[1]) >= float(t2[0]) - 0.001, "the tail trails while sweeping and reaches the head at the end")
	check(float(sl.timing(0.02, 1)[2]) == 0.0, "the second copy waits count_delay")
	inst = _inst(lib, [sl], cam)
	var sn: Node3D = inst._nodes[0][1]
	check(sn.get_child_count() == 3, "count 3 builds three slashes")
	var band := (sn.get_child(0) as MeshInstance3D).mesh
	check(band.get_aabb().size.y > 0.05, "cross adds the standing band")
	sl.update(inst, sn, 0.08)
	var sm := (sn.get_child(0) as MeshInstance3D).material_override as ShaderMaterial
	check(float(sm.get_shader_parameter("head")) > 0.0 and float(sm.get_shader_parameter("k")) > 0.0, "update drives head and k")
	check(not (sn.get_child(2) as MeshInstance3D).visible, "the third copy is not out yet at 0.08 s")
	inst.queue_free()

	# glints draw quads while alive; glyph circles rotate and draw in
	var gl: Resource = Glint.new()
	gl.count = 4
	gl.spread = 0.0
	var gy: Resource = Glyph.new()
	inst = _inst(lib, [gl, gy], cam)
	var gn: Node3D = inst._nodes[0][1]
	gl.update(inst, gn, 0.1)
	var gm := (gn.get_node("Glints") as MeshInstance3D).mesh
	check(gm != null and gm.get_surface_count() == 1 and gm.surface_get_array_len(0) == 4 * 6, "four live glints are four quads")
	gl.update(inst, gn, 5.0)
	gm = (gn.get_node("Glints") as MeshInstance3D).mesh
	check(gm == null or gm.get_surface_count() == 0, "no glints after their life")
	var yn: Node3D = inst._nodes[1][1]
	gy.update(inst, yn, 0.05)
	var ym := _mat(yn)
	var d0 := float(ym.get_shader_parameter("draw"))
	gy.update(inst, yn, 0.6)
	check(ym != null and d0 < float(ym.get_shader_parameter("draw")), "the glyph draws in over draw_in")
	inst.queue_free()

	# library textures for the look
	for n in ["lib_anime_petal", "lib_anime_leaf", "lib_anime_feather", "lib_anime_shard", "lib_anime_spark",
			"lib_anime_bubble", "lib_anime_droplet", "lib_glyph_circle_a", "lib_glyph_circle_b", "lib_glyph_circle_c"]:
		check(lib.tex(n) != null, "texture %s loads" % n)
	for e in ELEMENTS:
		check(lib.palettes.has("anime_" + e), "palette anime_%s" % e)

	# the twelve anime exemplars load, play their layers and write back the same
	var effects := ProjectSettings.globalize_path("res://").path_join("../effects").simplify_path()
	var dir := effects.path_join("exemplars/anime")
	var files := Array(DirAccess.get_files_at(dir)).filter(func(f): return f.ends_with(".fx.json"))
	check(files.size() == 12, "twelve anime exemplars (%d)" % files.size())
	var kinds := {}
	for f in files:
		var g := Graph.load_file(dir + "/" + f)
		check(str(g.get("style_pack", "")) == "anime" and lib.palettes.has(str(g.get("palette", ""))), "%s: anime pack on an anime palette" % f)
		var rec = Graph.to_recipe(g)
		check(rec.layers.size() == (g["layers"] as Array).size(), "%s: every layer is known" % f)
		var again: Dictionary = Graph.to_graph(rec, {"name": g["name"]})
		check(JSON.stringify(again["layers"]) == JSON.stringify(Graph.to_graph(Graph.to_recipe(again), {})["layers"]), "%s: layers round-trip" % f)
		for l in rec.layers:
			kinds[Graph.kind_of(l)] = true
	for k in ["slash", "glint", "glyph"]:
		check(kinds.has(k), "the exemplars use the %s layer" % k)

	# the element presets: seven elements, each fragment a layer the engine knows with the fields it has
	var presets: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(effects.path_join("style-packs/anime-elements.json")))
	var ids := []
	for e in presets["elements"]:
		ids.append(e["id"])
		check(lib.palettes.has(str(e["palette"])), "%s: palette %s" % [e["id"], e["palette"]])
		for fr in e["fragments"]:
			var layer: Dictionary = fr["layer"]
			var rec = Graph.to_recipe({"format": "fxgraph", "version": "0.2", "layers": [layer]})
			check(rec.layers.size() == 1, "%s fragment %s builds" % [e["id"], layer["type"]])
			if rec.layers.size() == 1:
				var props := {}
				for p in (rec.layers[0] as Resource).get_property_list():
					props[p["name"]] = true
				for key in layer:
					check(key == "type" or props.has(key), "%s fragment %s: field %s exists" % [e["id"], layer["type"], key])
	check(ids == ELEMENTS, "the seven elements in order")

	print("test_anime: %d checks, %d failed" % [checks, fails])
	quit(1 if fails > 0 else 0)
