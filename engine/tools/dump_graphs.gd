extends SceneTree
## Writes every job of a job list as an effect graph file, without rendering.
## usage: godot --headless --path engine -s tools/dump_graphs.gd -- <jobs file in engine/> <absolute output dir>

const Graph := preload("res://fx/fx_graph.gd")
const Composer := preload("res://fx/fx_game.gd")


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	var comp = Composer.new()
	var jobs: Array = JSON.parse_string(FileAccess.get_file_as_string("res://" + args[0]))
	DirAccess.make_dir_recursive_absolute(args[1])
	for j in jobs:
		var r = comp.compose(j["archetype"], j["element"], j["profile"], int(j["seed"]))
		Graph.save(Graph.to_graph(r, {"name": j["name"], "palette": j.get("palette", j["element"]), "seed": int(j["seed"]),
			"scale": float(j["profile"].get("size", 1.0)), "tier": int(j.get("tier", 2)), "extras": j.get("extras", [])}),
			args[1].path_join(str(j["name"]) + ".fx.json"))
	print("GRAPHS WRITTEN ", jobs.size())
	quit(0)
