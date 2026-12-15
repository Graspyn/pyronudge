extends SceneTree
## Round-trip test of the effect graph format: every job in jobs.json (+ jobs_ev.json) is composed, written as a graph,
## parsed back from JSON text and compared parameter by parameter with the composed recipe (numbers to the 6 decimals a graph stores).
## usage: godot --headless --path engine -s tools/check_graph.gd      exit code 0 = all effects identical

const Graph := preload("res://fx/fx_graph.gd")
const Composer := preload("res://fx/fx_game.gd")


## Equal within the 6 decimals a graph stores.
func _same(x, y) -> bool:
	match typeof(x):
		TYPE_FLOAT:
			return absf(x - y) <= 0.000001
		TYPE_VECTOR3, TYPE_VECTOR2:
			return (x - y).length() <= 0.000002
	return x == y


func _init() -> void:
	var comp = Composer.new()
	var bad := 0
	var n := 0
	for file in ["res://jobs.json", "res://jobs_ev.json"]:
		var jobs: Array = JSON.parse_string(FileAccess.get_file_as_string(file))
		for j in jobs:
			n += 1
			var a = comp.compose(j["archetype"], j["element"], j["profile"], int(j["seed"]))
			var text := JSON.stringify(Graph.to_graph(a, {"name": j["name"]}), "  ", false)
			var b = Graph.to_recipe(JSON.parse_string(text))
			# written again from what was read, the file must be the same text
			var text2 := JSON.stringify(Graph.to_graph(b, {"name": j["name"]}), "  ", false)
			var errs := []
			if a.layers.size() != b.layers.size():
				errs.append("layer count %d vs %d" % [a.layers.size(), b.layers.size()])
			for f in ["id", "length", "impact", "focus", "tags"]:
				if not _same(a.get(f), b.get(f)):
					errs.append("recipe.%s %s vs %s" % [f, a.get(f), b.get(f)])
			for i in mini(a.layers.size(), b.layers.size()):
				var la = a.layers[i]
				var lb = b.layers[i]
				if la.get_script() != lb.get_script():
					errs.append("layer %d kind" % i)
					continue
				for p in Graph._props(la):
					if not _same(la.get(p), lb.get(p)) or typeof(la.get(p)) != typeof(lb.get(p)):
						errs.append("layer %d %s.%s: %s vs %s" % [i, Graph.kind_of(la), p, la.get(p), lb.get(p)])
			if str(b.cues) != str(Graph.to_recipe(JSON.parse_string(text2)).cues):
				errs.append("sound cues not stable")
			if text != text2:
				errs.append("not stable: reading and writing again changes the file")
			if not errs.is_empty():
				bad += 1
				print("DIFF ", j["name"], ": ", errs.slice(0, 5))
	print("GRAPH CHECK %d effects, %d differ" % [n, bad])
	var old := _check_stored()
	quit(1 if bad > 0 or old > 0 else 0)


## Format 0.2 compatibility (docs/fxgraph-0.2.md, section 1): every stored effect file, read as stored and read with its
## version set to 0.2, gives the same recipe; the 0.2 top-level fields (role, stage, reserved ones) survive a round trip.
func _check_stored() -> int:
	var files := []
	var root := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	for dir in [root.path_join("effects/samples"), root.path_join("effects/stylized-mobile")]:
		for f in DirAccess.get_files_at(dir):
			if f.ends_with(".fx.json"):
				files.append(dir.path_join(f))
	var bad := 0
	var extra := {"role": "strike", "stage": {"performer": {"animation": "strike_heavy"}, "backdrop": "dark"},
		"phases": [{"name": "charge", "start": 0.0, "end": 0.2}], "sounds": [], "camera": {"keys": []}}
	for path in files:
		var g: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
		var g2 := g.duplicate(true)
		g2["version"] = "0.2"
		for k in extra:
			g2[k] = extra[k]
		var a = Graph.to_recipe(g)
		var b = Graph.to_recipe(g2)
		var errs := []
		for i in a.layers.size():
			for p in Graph._props(a.layers[i]):
				if not _same(a.layers[i].get(p), b.layers[i].get(p)):
					errs.append("layer %d %s" % [i, p])
		var back := Graph.to_graph(b, {"name": g.get("name", "")})
		for k in extra:
			if JSON.stringify(back.get(k)) != JSON.stringify(extra[k]):
				errs.append("%s lost on write" % k)
		if back.keys().find("role") != back.keys().find("class") + 1:
			errs.append("role not written after class")
		if not errs.is_empty():
			bad += 1
			print("DIFF stored ", path.get_file(), ": ", errs.slice(0, 5))
	print("STORED CHECK %d files, %d differ" % [files.size(), bad])
	return bad
