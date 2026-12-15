extends SceneTree
## Engine tests of user characters (docs/fxgraph-0.2.md, section 7): the fixture .glb files load, external references
## are removed, a character on the stage poses as a pure function of time, its anchors come from the mapped bones and
## its own animations and events drive the start time.
## usage: godot --headless --path engine -s tools/test_characters.gd      exit code 0 = all passed

const Stage := preload("res://fx/fx_stage.gd")
const Character := preload("res://fx/fx_character.gd")
const PROFILE := {"hips": "Hips", "chest": "Chest", "head": "Head", "hand_l": "LeftHand", "hand_r": "RightHand",
	"foot_l": "LeftFoot", "foot_r": "RightFoot", "weapon_tip": "Sword"}

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _bytes(name: String) -> PackedByteArray:
	var root := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	return FileAccess.get_file_as_bytes(root.path_join("app/fixtures/characters").path_join(name))


func _run() -> void:
	# parsing
	var p := Character.parse(_bytes("test_profile.glb"))
	_check(p["ok"], "test_profile.glb parses")
	if p["ok"]:
		_check(p["info"]["animations"].has("swing") and p["info"]["animations"].has("idle"), "animations %s" % p["info"]["animations"])
		_check("Hips" in p["info"]["bones"] and not p["info"]["static"], "bones %s" % [p["info"]["bones"]])
		p["scene"].free()
	for f in ["Fox.glb", "RiggedFigure.glb", "test_engine.glb"]:
		var q := Character.parse(_bytes(f))
		_check(q["ok"] and not q["info"]["static"], "%s parses with a skeleton" % f)
		if q["ok"]:
			q["scene"].free()
	_check(not Character.parse("not a model".to_utf8_buffer())["ok"], "plain text is refused")
	_test_external()
	# on the stage
	var rep := Stage.add_user_character("hero", _bytes("test_profile.glb"),
		{"mapping": PROFILE, "events": {"swing": {"windup": 0.1, "contact": 0.4, "recover": 0.65}}})
	_check(rep["ok"] and rep["id"] == "asset:hero", "added %s" % rep)
	_check(rep.get("anchors", {}).get("hips") == "Hips", "hips mapped")
	var st = Stage.new()
	root.add_child(st)
	var g := {"role": "strike", "impact": 0.8, "length": 1.5, "layers": [],
		"stage": {"performer": {"character": "asset:hero", "animation": "swing"}}}
	st.build(g)
	var perf: Dictionary = st.info["performer"]
	_check(perf["shown"] == "asset:hero", "the user character is shown")
	_check(is_equal_approx(float(perf["start"]), 0.4), "start from the contact event (%s)" % perf["start"])
	_check(st.info["warnings"].is_empty(), "no warnings %s" % [st.info["warnings"]])
	# pure function of time
	st.pose(0.4)
	var a1: Vector3 = st.anchor("hand_r").origin
	st.pose(0.8)
	var b: Vector3 = st.anchor("hand_r").origin
	st.pose(0.4)
	var a2: Vector3 = st.anchor("hand_r").origin
	_check(a1.is_equal_approx(a2), "same time, same pose (%s vs %s)" % [a1, a2])
	_check(a1.distance_to(b) > 0.05, "the swing moves the hand (%.3f m)" % a1.distance_to(b))
	# anchors stand in order, the character faces +X
	st.pose(-1.0)
	var h := {}
	for n in ["ground", "foot_l", "hips", "chest", "head"]:
		h[n] = st.anchor(n).origin.y
	_check(absf(h["ground"]) < 1e-4 and h["foot_l"] < h["hips"] and h["hips"] < h["chest"] and h["chest"] < h["head"],
		"anchor heights %s" % h)
	var hips: Vector3 = st.anchor("hips").origin
	_check(absf(hips.x + 1.1) < 0.2 and absf(hips.z) < 0.2, "hips over the performer slot %s" % hips)
	var hl: Vector3 = st.anchor("hand_l").origin
	var hr: Vector3 = st.anchor("hand_r").origin
	_check(hr.z > hl.z, "right hand on the right (+Z) when facing +X (%s, %s)" % [hl, hr])
	_check(st.anchor("weapon_tip").origin.distance_to(hr) < 1.0, "weapon tip near the right hand")
	# an unknown animation falls back to idle with a warning
	g["stage"]["performer"]["animation"] = "dance"
	st.build(g)
	_check(st.info["performer"]["animation"] == "idle" and st.info["warnings"].size() == 1, "unknown animation %s" % [st.info["warnings"]])
	# a character that was not added shows the default
	g["stage"]["performer"] = {"character": "asset:other"}
	st.build(g)
	_check(st.info["performer"]["shown"] == "default:fighter", "missing character shows the default")
	print("CHARACTER TEST ", "OK" if fails == 0 else "%d failed" % fails)
	quit(1 if fails > 0 else 0)


## A buffer uri pointing outside the file is removed with a warning (7.1).
func _test_external() -> void:
	var b := _bytes("test_profile.glb")
	var jlen := b.decode_u32(12)
	var json: Dictionary = JSON.parse_string(b.slice(20, 20 + jlen).get_string_from_utf8())
	json["images"] = [{"uri": "https://example.com/skin.png"}, {"uri": "../../secret.png"}]
	var text := JSON.stringify(json).to_utf8_buffer()
	while text.size() % 4 != 0:
		text.append(32)
	var rest := b.slice(20 + jlen)
	var out := PackedByteArray()
	out.resize(20)
	out.encode_u32(0, 0x46546c67)
	out.encode_u32(4, 2)
	out.encode_u32(8, 20 + text.size() + rest.size())
	out.encode_u32(12, text.size())
	out.encode_u32(16, 0x4e4f534a)
	out.append_array(text)
	out.append_array(rest)
	var w: Array = []
	var clean := Character._strip_external(out, w)
	_check(w.size() == 2, "two external references reported %s" % [w])
	_check(not clean.get_string_from_ascii().contains("secret"), "the reference is gone from the file")
