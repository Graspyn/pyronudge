extends SceneTree
## Engine tests of the motion analysis (fx/fx_motion.gd, docs/archive/specs/50-character-first.md):
## - the ten default moves: measured `contact` and `release` within 2 frames at 60 fps of the hand-set times in
##   effects/schema/stage.json;
## - user characters: test_profile.glb and test_engine.glb (swing, contact 0.4 s in their extras: the target is out of
##   reach, so the swing's stop), test_slow.glb (stops on the body) and test_follow.glb (follows through and stops only
##   at 0.8 s): their arm passes nearest the target's chest at CLOSEST, worked out from the bones below; measured within
##   3 frames; file events win when given;
##   Fox.glb and RiggedFigure.glb (no strike) are analysed without errors;
## - the same move twice gives identical JSON, effects/schema/humanoid_moves.json is up to date, every move under 2 s;
## - a strike effect made for strike_heavy (effects/schema/move_effect_fixture.json, written by app/shared's
##   graphForMove): impact at the measured contact, and its weapon-tip trail draws only inside the fast window, its
##   head on the blade's tip within 1 cm at held frames;
## - that effect used on test_slow.glb's attack_overhead (effects/schema/retarget_fixture.json, written by app/shared's
##   retargetGraph; the move's analysis is effects/schema/test_slow_moves.json, checked here to be up to date): impact
##   at that move's later contact, and the trail stays on its weapon tip within 1 cm at three held times.
## usage: godot --headless --path engine -s tools/test_motion.gd      exit code 0 = all passed

const Motion := preload("res://fx/fx_motion.gd")
const Analyse := preload("res://tools/analyse_move.gd")
const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const FRAME := 1.0 / 60.0
## test_slow and test_follow: the arm (shoulder 1.40 m up, 0.21 m right, weapon bone 0.61 m out) turns forward from
## 160 to 60 degrees off straight down between 0.45 and 0.62 s at an even rate. The default target (1.7 m mannequin
## scaled to the 1.55 m character) stands 1.003 m ahead with its chest 1.14 m up, so the bone passes nearest it at
## atan2(1.003, 1.40 - 1.14) = 75.5 degrees: 0.45 + 0.17 * (160 - 75.5) / 100 = 0.594 s.
const CLOSEST := 0.594
const PROFILE := {"hips": "Hips", "chest": "Chest", "head": "Head", "hand_l": "LeftHand", "hand_r": "RightHand",
	"foot_l": "LeftFoot", "foot_r": "RightFoot", "weapon_tip": "Sword"}
const ENGINE := {"hips": "pelvis", "chest": "spine_02", "head": "head", "hand_l": "hand_l", "hand_r": "hand_r",
	"foot_l": "foot_l", "foot_r": "foot_r", "weapon_tip": "weapon_r"}
const FOX := {"hips": "b_Hip_01", "chest": "b_Spine02_03", "head": "b_Head_05", "hand_l": "b_LeftHand_011",
	"hand_r": "b_RightHand_08", "foot_l": "b_LeftFoot02_018", "foot_r": "b_RightFoot02_022"}
const FIGURE := {"hips": "torso_joint_1", "chest": "torso_joint_3", "head": "neck_joint_2", "hand_l": "arm_joint_L_3",
	"hand_r": "arm_joint_R_3", "foot_l": "leg_joint_L_5", "foot_r": "leg_joint_R_5"}

var fails := 0
var repo := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _fixture(name: String) -> String:
	return repo.path_join("app/fixtures/characters").path_join(name)


func _run() -> void:
	_humanoid()
	_users()
	_move_effect()
	_retarget()
	print("MOTION TEST ", "OK" if fails == 0 else "%d failed" % fails)
	quit(1 if fails > 0 else 0)


func _humanoid() -> void:
	var stage = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/stage.json")))
	var ref: Dictionary = stage["characters"]["default:fighter"]["moves"]
	var a := Analyse.run(root, {"character": Motion.HUMANOID})
	_check(not a.has("error"), "humanoid analysed %s" % a.get("error", ""))
	if a.has("error"):
		return
	_check(a["moves"].size() == 10, "ten default moves (%d)" % a["moves"].size())
	for move in ref:
		var m: Dictionary = a["moves"][move]
		var ev: Dictionary = m["events"]
		for e in ["contact", "release"]:
			if not ref[move]["events"].has(e):
				_check(not ev.has(e), "%s has no measured %s" % [move, e])
				continue
			var want := float(ref[move]["events"][e])
			var got := float(ev.get(e, {}).get("t", -9.0))
			_check(absf(got - want) <= 2.0 * FRAME + 0.0001, "%s %s %.4f, hand-set %.4f" % [move, e, got, want])
		_check(int(a["ms"][move]) < 2000, "%s analysed in %d ms" % [move, a["ms"][move]])
		var last := 0.0
		for p in m["phases"]:
			var ok := is_equal_approx(float(p["start"]), last) and float(p["end"]) > float(p["start"])
			_check(ok, "%s phases in order %s" % [move, m["phases"]])
			last = float(p["end"])
	var heavy: Dictionary = a["moves"]["strike_heavy"]
	_check(heavy["role"] == "strike" and heavy["shape"]["arc"] != null, "strike_heavy is a strike with an arc")
	_check(heavy["shape"]["arc"]["direction"] == "overhead", "strike_heavy goes overhead (%s)" % heavy["shape"]["arc"]["direction"])
	var fw: Array = heavy["shape"]["fast_window"]
	var contact := float(heavy["events"]["contact"]["t"])
	_check(float(fw[0]) < contact and float(fw[1]) <= contact + 2.0 * FRAME, "fast window %s before contact %.3f" % [fw, contact])
	_check(a["moves"]["strike_spin"]["events"].has("turn"), "the spin turns")
	_check(a["moves"]["strike_spin"]["shape"]["arc"]["direction"] in ["left_to_right", "right_to_left"], "the spin is flat")
	_check(a["moves"]["knockdown"]["events"].has("land"), "the knockdown lands")
	var names := ["root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l", "foot_r"]
	var tr: Dictionary = heavy["tracks"]
	_check(tr["rate"] == 30 and tr["anchors"].keys().size() == names.size(), "tracks of every anchor at 30 Hz")
	var count := (tr["anchors"]["weapon_tip"]["p"] as Array).size()
	_check(count == 34, "1.1 s at 30 Hz is 34 samples (%d)" % count)
	# deterministic, and the stored file is this output
	var b := Analyse.run(root, {"character": Motion.HUMANOID})
	a.erase("ms")
	b.erase("ms")
	_check(JSON.stringify(a) == JSON.stringify(b), "the same analysis twice")
	var stored = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/humanoid_moves.json")))
	_check(stored is Dictionary and JSON.stringify(stored) == JSON.stringify(JSON.parse_string(JSON.stringify(a))),
		"effects/schema/humanoid_moves.json is up to date (run tools/analyse_move.gd with {\"character\": \"default:humanoid\"})")


func _users() -> void:
	for c in [["test_profile.glb", PROFILE, "swing", 0.4], ["test_engine.glb", ENGINE, "swing", 0.4],
			["test_slow.glb", PROFILE, "attack_overhead", CLOSEST], ["test_follow.glb", PROFILE, "attack_follow", CLOSEST]]:
		var req := {"character": "asset:t", "glb": _fixture(c[0]), "mapping": c[1], "moves": [c[2]]}
		var a := Analyse.run(root, req)
		_check(not a.has("error"), "%s analysed %s" % [c[0], a.get("error", "")])
		if a.has("error"):
			continue
		var m: Dictionary = a["moves"][c[2]]
		var got := float(m["events"].get("contact", {}).get("t", -9.0))
		_check(m["role"] == "strike", "%s %s is a strike (%s)" % [c[0], c[2], m["role"]])
		_check(absf(got - float(c[3])) <= 3.0 * FRAME + 0.0001, "%s contact %.4f, marked %.4f" % [c[0], got, c[3]])
		_check(int(a["ms"][c[2]]) < 2000, "%s analysed in %d ms" % [c[0], a["ms"][c[2]]])
		var b := Analyse.run(root, req)
		a.erase("ms")
		b.erase("ms")
		_check(JSON.stringify(a) == JSON.stringify(b), "%s: the same analysis twice" % c[0])
	# file events win over the measurement
	var f := Analyse.run(root, {"character": "asset:t", "glb": _fixture("test_slow.glb"), "mapping": PROFILE,
		"moves": ["attack_overhead"], "events": {"attack_overhead": {"contact": 0.7}}})
	var fe: Dictionary = f["moves"]["attack_overhead"]["events"]["contact"]
	_check(is_equal_approx(float(fe["t"]), 0.7) and fe["source"] == "file", "the file's contact wins %s" % fe)
	_check(float(f["moves"]["attack_overhead"]["phases"][2]["start"]) == 0.7, "phases follow the file's contact")
	# characters without a strike
	for c in [["Fox.glb", FOX], ["RiggedFigure.glb", FIGURE]]:
		var a := Analyse.run(root, {"character": "asset:t", "glb": _fixture(c[0]), "mapping": c[1]})
		_check(not a.has("error") and not a["moves"].is_empty(), "%s analysed %s" % [c[0], a.get("error", "")])
		for move in a.get("moves", {}):
			_check(int(a["ms"][move]) < 2000, "%s %s analysed in %d ms" % [c[0], move, a["ms"][move]])
	var fox := Analyse.run(root, {"character": "asset:t", "glb": _fixture("Fox.glb"), "mapping": FOX, "moves": ["Walk"]})
	_check(fox["moves"]["Walk"]["role"] == "locomotion" and fox["moves"]["Walk"]["events"].has("step_l"), "the fox walks and plants a foot")
	_check(Analyse.run(root, {"character": "asset:t", "glb": "/nonexistent.glb"}).has("error"), "a missing file is refused")
	_check(Analyse.run(root, {"character": "default:humanoid", "moves": ["dance"]}).has("error"), "an unknown move is refused")


func _move_effect() -> void:
	var g: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/move_effect_fixture.json")))
	var heavy: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/humanoid_moves.json")))["moves"]["strike_heavy"]
	var contact := float(heavy["events"]["contact"]["t"])
	var fw: Array = heavy["shape"]["fast_window"]
	_check(is_equal_approx(float(g["impact"]), contact), "impact %.4f at the measured contact %.4f" % [g["impact"], contact])
	var st = Stage.new()
	root.add_child(st)
	st.build(g)
	_check(absf(Stage.event_time(st.info["performer"], "contact") - contact) < 1e-4, "the performer's contact at impact")
	_trail_on_tip(g, st, fw, [])
	st.queue_free()


## Plays `g` on the built stage and checks its first layer, a trail on the weapon tip: drawn only between its start
## and end, inside the fast window `fw`, its head on the tip within 1 cm at `held` times (or five times around it).
func _trail_on_tip(g: Dictionary, st, fw: Array, held: Array) -> void:
	var cam := Camera3D.new()
	root.add_child(cam)
	var inst = Instance.new()
	root.add_child(inst)
	inst.stage = st
	var lib = Lib.new()
	inst.setup(lib, Graph.to_recipe(Stage.resolve_graph(g)["graph"]), lib.palettes["fire"], cam, 1)
	var trail = inst._nodes[0][0]
	var node: Node3D = inst._nodes[0][1]
	var t0: float = trail.start
	var t1: float = trail.start + trail.life
	_check(t0 >= float(fw[0]) - 1e-6 and t1 <= float(fw[1]) + 1e-6, "trail %.3f..%.3f inside the fast window %s" % [t0, t1, fw])
	var times: Array = held if not held.is_empty() else [t0 - 0.02, t0 + 0.01, (t0 + t1) * 0.5, t1 - 0.005, t1 + 0.02]
	for t in times:
		inst.time = t
		inst._process(0.0)
		var inside: bool = t >= t0 and t <= t1
		_check(node.visible == inside, "trail drawn at %.3f: %s, inside the window: %s" % [t, node.visible, inside])
		if not inside:
			continue
		_check((node.get_meta("core") as MeshInstance3D).mesh != null, "trail has a ribbon at %.3f" % t)
		var head: Vector3 = trail.point_at(inst, t - t0)
		inst.restore_pose()
		var tip: Vector3 = st.anchor_at("weapon_tip", t).origin
		_check(head.distance_to(tip) < 0.01, "trail head on the weapon tip at %.3f: %.4f m off" % [t, head.distance_to(tip)])
	inst.queue_free()
	cam.queue_free()


func _retarget() -> void:
	var req := {"character": "asset:test_slow", "glb": _fixture("test_slow.glb"), "mapping": PROFILE}
	var a := Analyse.run(root, req)
	var stored = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/test_slow_moves.json")))
	a.erase("ms")
	_check(stored is Dictionary and JSON.stringify(stored) == JSON.stringify(JSON.parse_string(JSON.stringify(a))),
		"effects/schema/test_slow_moves.json is up to date (tools/analyse_move.gd on test_slow.glb with its mapping)")
	var slow: Dictionary = stored["moves"]["attack_overhead"]
	var heavy: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/humanoid_moves.json")))["moves"]["strike_heavy"]
	var contact := float(slow["events"]["contact"]["t"])
	var fw: Array = slow["shape"]["fast_window"]
	_check(contact > float(heavy["events"]["contact"]["t"]) + 0.05, "test_slow lands later than strike_heavy")
	var g: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(repo.path_join("effects/schema/retarget_fixture.json")))
	_check(is_equal_approx(float(g["impact"]), contact), "retargeted impact %.4f at test_slow's contact %.4f" % [g["impact"], contact])
	var rep := Stage.add_user_character("asset:test_slow", FileAccess.get_file_as_bytes(_fixture("test_slow.glb")), {"mapping": PROFILE})
	_check(rep["ok"], "test_slow added to the stage %s" % rep.get("error", ""))
	var st = Stage.new()
	root.add_child(st)
	st.build(g)
	_check(st.info["performer"]["character"] == "asset:test_slow", "test_slow performs (%s)" % st.info["performer"]["character"])
	_check(absf(Stage.event_time(st.info["performer"], "contact") - contact) < 1e-4, "test_slow's contact at impact")
	var t0 := float(g["layers"][0]["start"])
	var t1 := t0 + float(g["layers"][0]["life"])
	_trail_on_tip(g, st, fw, [t0 + 0.01, (t0 + t1) * 0.5, t1 - 0.005])
	st.queue_free()
