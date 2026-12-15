extends SceneTree
## Engine tests of the last look gaps (spec 97b):
## - charred marks: `charred` and `embers` reach the decal shader of a lit mark and its cooling, the `char` kind has both
##   on, and a lit mark without them leaves them unset (drawn exactly as before);
## - a dark distortion core: `dark` above 0 draws a ring or heat patch with the core shader (no depth test) and its core
##   settings, a distortion without it keeps the shader and settings it had;
## - instances with a `cel` material draw their own cel tones (the unshaded material stack), not the stage-lit shader;
##   instances without cel stay lit.
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_look_gaps.gd      exit code 0 = all pass

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const MatStack := preload("res://fx/fx_material.gd")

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
	g["length"] = 2.0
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
	_test_char(st)
	_test_dark_core(st)
	_test_instances_cel(st)
	print("look gap tests: %s" % ("all passed" if _bad == 0 else "%d failed" % _bad))
	quit(1 if _bad > 0 else 0)


func _decal(inst, i: int) -> ShaderMaterial:
	return ((inst._nodes[i][1] as Node3D).get_meta("decal") as MeshInstance3D).material_override as ShaderMaterial


func _test_char(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "ground_mark", "mark": "molten", "life": 2.0, "cool_time": 1.0},
		{"type": "ground_mark", "mark": "molten", "charred": 1.0, "life": 2.0, "cool_time": 1.0},
		{"type": "ground_mark", "mark": "char", "life": 2.0, "cool_time": 1.0},
		{"type": "ground_mark", "mark": "char", "embers": 0.0, "charred": 0.5, "life": 2.0, "cool_time": 1.0},
	]
	var inst = _inst(st, g)
	var plain := _decal(inst, 0)
	_check(plain.get_shader_parameter("char_amount") == null and plain.get_shader_parameter("embers") == null,
		"a lit mark without charred or embers leaves them unset (drawn as before)")
	var ch := _decal(inst, 1)
	_check(_num(ch, "char_amount") == 1.0 and _num(ch, "embers") == 0.0, "charred reaches the decal shader")
	var kind := _decal(inst, 2)
	_check(kind.shader.resource_path.ends_with("fx_decal.gdshader") and _num(kind, "char_amount") == 1.0
		and _num(kind, "embers") > 0.3 and _num(kind, "ember_glow") > 0.0, "the char kind: a lit mark, charred, with embers")
	var own := _decal(inst, 3)
	_check(_num(own, "char_amount") == 0.5 and _num(own, "embers") == 0.0, "a layer's own charred and embers win over the kind's")
	_at(inst, 0.05)
	var c0 := _num(kind, "cooled")
	_at(inst, 1.2)
	var c1 := _num(kind, "cooled")
	_check(c0 < 0.15 and c1 > 0.99, "the embers cool with the mark (%.2f -> %.2f)" % [c0, c1])
	inst.queue_free()


func _test_dark_core(st) -> void:
	var g := _base()
	g["layers"] = [
		{"type": "distort", "shape": "ring", "life": 1.0},
		{"type": "distort", "shape": "ring", "dark": 0.9, "core": 0.5, "core_rim": 0.6, "life": 1.0},
		{"type": "distort", "shape": "heat", "dark": 0.7, "life": 1.0},
		{"type": "distort", "shape": "cone", "dark": 0.7, "life": 1.0},
	]
	var inst = _inst(st, g, "arcane")
	_at(inst, 0.3)
	var mats := []
	for pair in inst._nodes:
		mats.append(((pair[1] as Node3D).get_meta("mi") as MeshInstance3D).material_override as ShaderMaterial)
	_check(mats[0].shader.resource_path.ends_with("fx_distort.gdshader") and mats[0].get_shader_parameter("dark") == null,
		"a distortion without a core keeps its shader and settings")
	var core_code: String = mats[1].shader.code
	_check(mats[1].shader.resource_path == "" and core_code.contains("depth_test_disabled") and _num(mats[1], "dark") == 0.9
		and _num(mats[1], "core") == 0.5 and _num(mats[1], "core_rim") > 0.0, "a dark ring core: the core shader and its settings")
	_check(mats[1].shader == mats[2].shader and _num(mats[2], "dark") == 0.7, "a heat patch takes the core too, one shared shader")
	_check(mats[3].shader.resource_path.ends_with("fx_distort.gdshader") and mats[3].get_shader_parameter("dark") == null,
		"a cone has no core")
	inst.queue_free()


func _test_instances_cel(st) -> void:
	var g := _base()
	var line := [{"source": "line", "from": [-1, 0, 0], "to": [1, 0, 0]}]
	g["layers"] = [
		{"type": "instances", "curves": line, "count": 4, "shape": "spike", "life": 1.0},
		{"type": "instances", "curves": line, "count": 4, "shape": "spike", "life": 1.0, "material": {"cel": {"steps": 3, "rim": 0.3}}},
		{"type": "instances", "curves": line, "count": 4, "shape": "spike", "life": 1.0, "shading": "unshaded"},
	]
	var inst = _inst(st, g, "anime_earth")
	var mats := []
	for pair in inst._nodes:
		mats.append(((pair[1] as Node3D).get_meta("mm") as MultiMeshInstance3D).material_override as ShaderMaterial)
	_check(mats[0].shader == MatStack.SHADERS["lit"], "instances without cel stay lit by the stage")
	_check(mats[1].shader == MatStack.SHADERS["mix"] and _num(mats[1], "cel_steps") == 3.0,
		"instances with cel draw their own cel tones (the unshaded stack)")
	_check(mats[2].shader == MatStack.SHADERS["mix"], "unshaded instances as before")
	inst.queue_free()
