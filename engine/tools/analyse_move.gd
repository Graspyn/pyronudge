extends SceneTree
## Motion analysis of a character's moves (fx/fx_motion.gd, docs/archive/specs/50-character-first.md). The API runs it when a
## character is added and when the analysis version changes.
## usage: godot --headless --path engine -s tools/analyse_move.gd -- <request.json> <out.json>
##   request: {"character": "default:humanoid" | "asset:<id>", "glb": "/abs/file.glb" (user characters),
##             "mapping": {anchor: bone}, "loop": {animation: bool}, "events": {animation: {event: s}} (from the file),
##             "moves": [names] (default: all)}
##   out: {"version", "character", "moves": {name: analysis}} or {"error": "..."}; with "timing": true in the request
##   also "ms": {name: milliseconds}
## effects/schema/humanoid_moves.json is this tool's output for {"character": "default:humanoid"}; test_motion.gd
## checks that it is up to date.
## exit code 0 = written, 1 = refused (the out file then holds the error)

const Motion := preload("res://fx/fx_motion.gd")
const Stage := preload("res://fx/fx_stage.gd")


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 2:
		print("usage: -- <request.json> <out.json>")
		quit(2)
		return
	var req = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var out := run(root, req if req is Dictionary else {})
	if not (req is Dictionary and req.get("timing", false)):
		out.erase("ms")
	var f := FileAccess.open(args[1], FileAccess.WRITE)
	f.store_string(JSON.stringify(out) + "\n")
	f.close()
	quit(1 if out.has("error") else 0)


## The analysis of every requested move. Shared with the tests.
static func run(parent: Node, req: Dictionary) -> Dictionary:
	var character := str(req.get("character", Motion.HUMANOID))
	var events: Dictionary = req.get("events", {}) if req.get("events") is Dictionary else {}
	if character != Motion.HUMANOID:
		if not character.begins_with("asset:"):
			return {"error": "unknown character '%s'" % character}
		var bytes := FileAccess.get_file_as_bytes(str(req.get("glb", "")))
		if bytes.is_empty():
			return {"error": "the character file could not be read"}
		var rep := Stage.add_user_character(character, bytes, {"mapping": req.get("mapping", {}), "loop": req.get("loop", {})})
		if not rep["ok"]:
			return {"error": rep["error"]}
	var shown := "default:fighter" if character == Motion.HUMANOID else character
	var names: Array = req.get("moves", []) if req.get("moves") is Array and not req["moves"].is_empty() else Stage.moves_of(shown).keys()
	names.sort()
	var moves := {}
	var ms := {}
	for name in names:
		var t0 := Time.get_ticks_usec()
		var fe = events.get(name, {})
		var a := Motion.analyse(parent, character, str(name), fe if fe is Dictionary else {})
		ms[name] = int((Time.get_ticks_usec() - t0) / 1000)
		if a.has("error"):
			return {"error": a["error"]}
		moves[name] = a
	if character != Motion.HUMANOID:
		Stage.user_characters.erase(character)
	return {"version": Motion.VERSION, "character": character, "moves": moves, "ms": ms}
