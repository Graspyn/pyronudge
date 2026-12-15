extends SceneTree
## Tests of the anchor samples of the web player (fx_instance.gd, anchor_grid): with the grid on, anchor_points() and
## anchor_point() stay within a few millimetres (under a pixel of the preview) of the exact samples for the effects with character trails, and after
## restore_pose() the characters stand where an exact pose puts them.
## usage: godot --headless --path engine -s tools/test_anchor_grid.gd      exit code 0 = all passed

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const FILES := ["realistic/realistic__sword_trail__lightning.fx.json", "realistic/realistic__spin_strike__lightning.fx.json",
	"realistic/realistic__spin_strike_aaa__lightning.fx.json"]
const ANCHORS := [["weapon_tip", "weapon_grip"], ["hand_r", "none"], ["target:chest", "none"]]
const MAX_STRAY := 0.0025

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var lib = Lib.new()
	var dir := ProjectSettings.globalize_path("res://").path_join("../effects/samples").simplify_path()
	for f in FILES:
		var g: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join(f)))
		var st = Stage.new()
		root.add_child(st)
		st.build(g)
		var exact = Instance.new()
		var grid = Instance.new()
		for inst in [exact, grid]:
			inst.stage = st
		var length := float(g.get("length", 1.0))
		var worst := 0.0
		var t := 0.0
		while t <= length:
			for pair in ANCHORS:
				Instance.anchor_grid = 0.0
				var want: Array = exact.anchor_points(pair[0], pair[1], t)
				var want_one: Vector3 = exact.anchor_point(pair[0], t)
				Instance.anchor_grid = 240.0
				var got: Array = grid.anchor_points(pair[0], pair[1], t)
				var got_one: Vector3 = grid.anchor_point(pair[0], t)
				worst = maxf(worst, maxf((got[0] as Vector3).distance_to(want[0]), (got[1] as Vector3).distance_to(want[1])))
				worst = maxf(worst, got_one.distance_to(want_one))
			t += 0.0137
		_check(worst < MAX_STRAY, "%s: grid samples stray %.5f m from the exact ones" % [f, worst])
		# the characters are back at the instance's time after sampling other times
		grid.time = length * 0.5
		grid.anchor_points("weapon_tip", "none", 0.0)
		grid.restore_pose()
		var after: Vector3 = st.anchor("weapon_tip").origin
		st.pose(length * 0.5)
		_check(after.distance_to(st.anchor("weapon_tip").origin) < 0.000001, "%s: restore_pose() poses the instance's time" % f)
		print("%s: worst stray %.6f m" % [f, worst])
		for inst in [exact, grid]:
			inst.free()
		st.queue_free()
	Instance.anchor_grid = 0.0
	print("ANCHOR GRID %s" % ("ok" if fails == 0 else "%d failed" % fails))
	quit(1 if fails > 0 else 0)
