extends SceneTree
## The sound cue sheet of an effect graph, as JSON (fx/fx_sound.gd stays the one place that derives cues from layers).
## usage: godot --headless --path engine -s tools/cues_one.gd -- <graph file> [<output file>]
##   writes {"length": s, "impact": s, "cues": [{t, type, s, d}, ...]} to the output file, or prints it on one line
##   starting with "CUES " when no output file is given. `start_at` on layers is resolved first, as the player does.
## usage: godot --headless --path engine -s tools/cues_one.gd -- --check | --record
##   the cue sheets of the 115 composed effects (jobs.json + jobs_ev.json) against tools/cues_115.json; --record writes
##   that fixture. Exit code 0 = no effect differs.

const Graph := preload("res://fx/fx_graph.gd")
const Stage := preload("res://fx/fx_stage.gd")
const Composer := preload("res://fx/fx_game.gd")
const FIXTURE := "res://tools/cues_115.json"


static func sheet(g: Dictionary) -> Dictionary:
	var r = Graph.to_recipe(Stage.resolve_graph(g)["graph"])
	return {"length": r.length, "impact": r.impact, "cues": r.cues}


func _jobs() -> Dictionary:
	var comp = Composer.new()
	var out := {}
	for file in ["res://jobs.json", "res://jobs_ev.json"]:
		for j in JSON.parse_string(FileAccess.get_file_as_string(file)):
			var a = comp.compose(j["archetype"], j["element"], j["profile"], int(j["seed"]))
			# what a saved file plays: the graph is the reference
			out[j["name"]] = Graph.to_recipe(JSON.parse_string(JSON.stringify(Graph.to_graph(a, {"name": j["name"]})))).cues
	return out


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		printerr("usage: cues_one.gd -- <graph file> [<output file>] | --check | --record")
		quit(2)
		return
	if args[0] == "--record" or args[0] == "--check":
		var now := _jobs()
		if args[0] == "--record":
			var f := FileAccess.open(FIXTURE, FileAccess.WRITE)
			f.store_string(JSON.stringify(now, "\t", true) + "\n")
			f.close()
			print("CUES RECORDED %d effects" % now.size())
			quit(0)
			return
		var was: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(FIXTURE))
		var bad := 0
		for name in now:
			if JSON.stringify(now[name], "", true) != JSON.stringify(was.get(name), "", true):
				bad += 1
				print("DIFF ", name)
		for name in was:
			if not now.has(name):
				bad += 1
				print("MISSING ", name)
		print("CUES CHECK %d effects, %d differ" % [now.size(), bad])
		quit(1 if bad > 0 else 0)
		return
	var g = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if not g is Dictionary:
		printerr("not an effect graph: ", args[0])
		quit(1)
		return
	var text := JSON.stringify(sheet(g))
	if args.size() > 1:
		var f := FileAccess.open(args[1], FileAccess.WRITE)
		f.store_string(text + "\n")
		f.close()
	else:
		print("CUES ", text)
	quit(0)
