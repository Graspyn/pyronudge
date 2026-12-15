extends SceneTree
## Composes effects from composer inputs and writes them as effect graphs, without rendering.
## usage: godot --headless --path engine -s tools/compose_one.gd -- <request file> <output file>
## Request file: one JSON object, or an array of them:
##   {"name": "...", "archetype": "aoe_blast", "element": "fire", "profile": {"weight": 1, "power": 2,
##    "weapon": "magic", "size": 1.0}, "seed": 7}
## Output file: the graph, or an array of graphs in request order. A request that cannot be composed gives
## {"error": "..."} in its place and exit code 1.

const Graph := preload("res://fx/fx_graph.gd")
const Composer := preload("res://fx/fx_game.gd")


func _one(comp, j: Dictionary) -> Dictionary:
	var archetype := str(j.get("archetype", ""))
	var element := str(j.get("element", ""))
	if not comp.has_method("_" + archetype):
		return {"error": "unknown archetype: " + archetype}
	if not comp.STYLE.has(element):
		return {"error": "unknown element: " + element}
	var profile: Dictionary = j.get("profile", {})
	var seed := int(j.get("seed", 1))
	var r = comp.compose(archetype, element, profile, seed)
	return Graph.to_graph(r, {"name": str(j.get("name", archetype + "__" + element)), "palette": str(j.get("palette", element)),
		"seed": seed, "scale": float(profile.get("size", 1.0)), "tier": int(j.get("tier", 2)), "extras": j.get("extras", [])})


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	var req = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var many := typeof(req) == TYPE_ARRAY
	var out := []
	var failed := false
	for j in (req if many else [req]):
		var g := _one(Composer.new(), j)
		failed = failed or g.has("error")
		out.append(g)
	var f := FileAccess.open(args[1], FileAccess.WRITE)
	f.store_string(JSON.stringify(out if many else out[0], "\t") + "\n")
	f.close()
	print("COMPOSED ", out.size())
	quit(1 if failed else 0)
