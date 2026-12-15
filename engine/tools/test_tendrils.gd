extends SceneTree
## Tests of docs/tendrils-water-pull.md: tendril spines, the coil round two points, water keys, the stage pull and the
## graph round trip of the sample.
## usage: godot --headless --path engine -s tools/test_tendrils.gd      exit code 0 = all pass

const Tendril := preload("res://fx/layers/fx_tendril.gd")
const Water := preload("res://fx/layers/fx_water.gd")
const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")

var _bad := 0


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


func _strand(wrap := -1) -> Tendril.Strand:
	var s := Tendril.Strand.new()
	s.root = Vector3(2, 0, 0)
	s.inward = Vector3(-1, 0, 0)
	s.length = 3.0
	s.wrap = wrap
	return s


func _init() -> void:
	var t := Tendril.new()
	t.life = 2.0
	t.wiggle = 0.0
	t.segments = 30
	# a grown spine has the tendril's length, starts at its root and leans in
	var pts := t.spine(_strand(), 1.0, null, null, null, 0)
	var len := 0.0
	for i in pts.size() - 1:
		len += pts[i].distance_to(pts[i + 1])
	_check(pts.size() == 31 and absf(len - 3.0) < 0.01, "spine of %d points, %.3f m long" % [pts.size(), len])
	_check(pts[0].distance_to(Vector3(2, 0, 0)) < 0.001 and pts[30].x < 2.0, "rooted on the ring, leaning in")
	# before it has grown it is under the floor
	var early := t.spine(_strand(), 0.0, null, null, null, 0)
	_check(early[30].y <= 0.001, "at the start the tip is still underground (%.2f)" % early[30].y)
	# seek bends the tip towards the point
	t.seek_amount = 1.0
	var target := Vector3(0, 1.0, 1.5)
	var seeking := t.spine(_strand(), 1.5, target, null, null, 0)
	_check(seeking[30].distance_to(target) < pts[30].distance_to(target), "seek brings the tip closer to its point")
	t.seek_amount = 0.0
	# a wrapping tendril ends on the helix round a -> b
	t.wrap_count = 1
	t.wrap_start = 0.2
	t.wrap_in = 0.1
	t.retract = 0.0
	var a := Vector3(0, 0.9, 0)
	var b := Vector3(0, 1.4, 0)
	var coil := t.spine(_strand(0), 1.2, null, a, b, 1)
	var worst := 0.0
	var j0 := int(round(30.0 * (1.0 - t.wrap_share)))
	for j in range(j0, 31):
		var p: Vector3 = coil[j]
		var r := Vector2(p.x, p.z).length()
		worst = maxf(worst, absf(r - t.wrap_radius * lerpf(1.15, 0.85, float(j - j0) / float(30 - j0))))
	_check(worst < 0.03, "the coil keeps its radius round the axis (worst %.3f m)" % worst)
	var moved := t.spine(_strand(0), 1.2, null, a + Vector3(0.5, 0, 0), b + Vector3(0.5, 0, 0), 1)
	_check(absf((moved[30] - coil[30]).x - 0.5) < 0.001, "the coil follows its anchors")
	# water keys
	var w := Water.new()
	w.life = 2.0
	w.keys = {"whirl": [[0, 0], [0.5, 1.0], [1, 0]], "swirl": [[0, 0], [1, 2]]}
	_check(absf(w.value("whirl", 0.25) - 0.5) < 0.001 and w.value("swell", 0.5) == 0.0, "water keys are sampled")
	_check(absf(w.turned(2.0) - 2.0) < 0.01, "the keyed swirl is summed over time (%.3f rad)" % w.turned(2.0))
	# stage pull
	var slot := {"position": [1, 0, 0], "facing": 90.0, "pull": {"to": [0, -1, 0], "start": 1.0, "end": 2.0, "ease": 1.0, "spin": 90}}
	_check(Stage.pull_at(slot, 0.5).origin.is_equal_approx(Vector3(1, 0, 0)), "before the pull it stands at its position")
	_check(Stage.pull_at(slot, 1.5).origin.is_equal_approx(Vector3(0.5, -0.5, 0)), "half way at the middle of the pull")
	_check(Stage.pull_at(slot, 3.0).origin.is_equal_approx(Vector3(0, -1, 0)), "after it, at `to`")
	var resolved: Dictionary = Stage.resolve_graph({"impact": 0.5, "length": 2.0, "layers": [{"type": "sprite"}],
		"stage": {"target": {"pull": slot["pull"]}}})["graph"]
	_check(resolved["stage"]["target"].has("pull"), "resolve_graph keeps the pull")
	# the sample reads and writes back the same
	var path := ProjectSettings.globalize_path("res://").path_join("../effects/samples/realistic/realistic__tentacle_maelstrom__abyss.fx.json").simplify_path()
	var g := Graph.load_file(path)
	var r = Graph.to_recipe(g)
	var kinds := []
	for l in r.layers:
		kinds.append(Graph.kind_of(l))
	_check("tendril" in kinds and "water" in kinds, "the sample has tendril and water layers (%d layers)" % kinds.size())
	var again: Dictionary = Graph.to_graph(r, {"name": g["name"]})
	_check(JSON.stringify(again["layers"]) == JSON.stringify(Graph.to_graph(Graph.to_recipe(again), {})["layers"]), "the sample's layers round-trip")
	print("TENDRIL TESTS %d failed" % _bad)
	quit(1 if _bad > 0 else 0)
