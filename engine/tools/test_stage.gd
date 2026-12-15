extends SceneTree
## Engine tests of the stage (docs/fxgraph-0.2.md): every stored effect builds its stage and poses without errors,
## poses are a pure function of time, the characters line up with the effect's times, the legacy figure only shows
## when asked for and the graph has neither stage nor role.
## usage: godot --headless --path engine -s tools/test_stage.gd      exit code 0 = all passed

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const Look := preload("res://fx/fx_look.gd")
const FIXTURE := "effects/schema/resolve_fixture.json"

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", what)


func _init() -> void:
	_run.call_deferred()


func _files() -> Array:
	var out := []
	var root := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	for dir in [root.path_join("effects/samples"), root.path_join("effects/stylized-mobile")]:
		for f in DirAccess.get_files_at(dir):
			if f.ends_with(".fx.json"):
				out.append(dir.path_join(f))
	return out


func _run() -> void:
	var st = Stage.new()
	root.add_child(st)
	var roles := {}
	for path in _files():
		var g: Dictionary = Graph.load_file(path)
		st.build(g)
		var info: Dictionary = st.info
		roles[info["role"]] = int(roles.get(info["role"], 0)) + 1
		_check(info["warnings"].is_empty(), "%s warnings %s" % [path.get_file(), info["warnings"]])
		_check(float(info["preroll"]) >= 0.0 and float(info["preroll"]) <= Stage.PREROLL_MAX, "%s preroll" % path.get_file())
		for t in [-0.5, 0.0, float(g.get("impact", 0.0)), float(g.get("length", 1.0)), 5.0]:
			st.pose(t)
		# the target's contact is the effect's impact
		if str(info["target"]["character"]) != "none":
			_check(absf(Stage.event_time(info["target"], "contact") - float(g.get("impact", 0.0))) < 1e-5, "%s target contact" % path.get_file())
		var perf: Dictionary = info["performer"]
		match str(info["role"]):
			"strike":
				_check(absf(Stage.event_time(perf, "contact") - float(g["impact"])) < 1e-5, "%s strike contact at impact" % path.get_file())
			"shot":
				_check(absf(Stage.event_time(perf, "release") - Stage.launch_time(g)) < 1e-5, "%s release at launch" % path.get_file())
	print("STAGE roles ", roles)

	# seek(t) twice gives the same pose, whatever was posed in between
	var g := Graph.load_file(ProjectSettings.globalize_path("res://player_default.fx.json"))
	st.build(g)
	for t in [-0.2, 0.06, 0.3]:
		st.pose(t)
		var a := [st.anchor("weapon_tip"), st.anchor("target:chest"), st.anchor("hand_l")]
		st.pose(0.9)
		st.pose(-0.1)
		st.pose(t)
		var b := [st.anchor("weapon_tip"), st.anchor("target:chest"), st.anchor("hand_l")]
		for i in a.size():
			_check(a[i].is_equal_approx(b[i]), "pose at %.2f not repeatable (%d)" % [t, i])
	# the weapon really swings: the tip moves by more than a metre from the windup to the contact
	st.pose(-0.1)
	var w0: Vector3 = st.anchor("weapon_tip").origin
	st.pose(float(g["impact"]))
	var w1: Vector3 = st.anchor("weapon_tip").origin
	_check(w0.distance_to(w1) > 1.0, "weapon tip moves in a strike (%.2f m)" % w0.distance_to(w1))
	# at contact the tip is near the target (within 0.8 m of its chest line)
	var chest: Vector3 = st.anchor("target:chest").origin
	_check(Vector2(w1.x - chest.x, w1.z - chest.z).length() < 0.8, "tip reaches the target at contact (%s vs %s)" % [w1, chest])
	# anchors of a standing character: heights in order, ground on the ground
	st.pose(-5.0)
	var h := {}
	for n in ["ground", "foot_l", "hips", "chest", "head"]:
		h[n] = st.anchor(n).origin.y
	_check(absf(h["ground"]) < 1e-5 and h["foot_l"] < h["hips"] and h["hips"] < h["chest"] and h["chest"] < h["head"] and h["head"] < 1.75,
		"anchor heights %s" % h)
	# root faces +X for the strike performer: its basis x is +X
	_check(st.anchor("root").basis.x.is_equal_approx(Vector3.RIGHT), "performer faces +X")

	# legacy figure only without stage and role, and only when asked for
	st.build(g, true)
	_check(st.is_legacy(), "legacy without stage and role")
	var g2 := g.duplicate(true)
	g2["role"] = "hit"
	st.build(g2, true)
	_check(not st.is_legacy(), "a role means the new stage even with FX_STAGE=legacy")
	_check(str(st.info["performer"]["character"]) == "none", "hit: no performer")
	# stage overrides
	var g3 := g.duplicate(true)
	g3["stage"] = {"performer": {"animation": "strike_spin", "start": 0.0, "speed": 2.0}, "target": {"character": "none"}, "backdrop": "dark"}
	st.build(g3)
	_check(float(st.info["performer"]["start"]) == 0.0 and float(st.info["performer"]["speed"]) == 2.0, "explicit start and speed")
	_check(st.info["backdrop"] == "dark" and st.info["ground"] == "dark", "backdrop and ground")
	_check(str(st.info["target"]["shown"]) == "none", "target none")
	for bd in ["grit", "calm"]:  # the look-aware sets of spec 93a
		var g4 := g.duplicate(true)
		g4["stage"] = {"backdrop": bd}
		st.build(g4)
		_check(st.info["backdrop"] == bd and st.info["ground"] == bd, "%s backdrop brings its own ground" % bd)
	_test_anchors(st)
	_test_fixture()
	await _test_guide()
	await _test_grounds()
	print("STAGE TEST ", "OK" if fails == 0 else "%d failed" % fails)
	quit(1 if fails > 0 else 0)


## Anchored layers (4.3): a layer on weapon_tip with anchor_follow continuous sits on the bone at every held time
## (within 1 cm); a spawn layer stays where the anchor was at its start; a projectile's `to` lands on anchor_to.
func _test_anchors(st) -> void:
	var g := Graph.load_file(ProjectSettings.globalize_path("res://player_default.fx.json"))
	g["layers"] = [
		{"type": "sprite", "life": 0.5, "anchor": "weapon_tip", "anchor_follow": "continuous"},
		{"type": "sprite", "life": 0.5, "anchor": "target:chest", "offset": [0, 0.2, 0], "start": 0.05},
		{"type": "projectile", "life": 0.3, "anchor": "hand_r", "anchor_to": "target:chest", "from": [0, 0, 0], "to": [0, 0, 0]},
		{"type": "sprite", "life": 0.5, "anchor": "chest", "anchor_orient": "facing", "offset": [0.5, 0, 0]},
	]
	g["length"] = 0.5
	st.build(g)
	var cam := Camera3D.new()
	root.add_child(cam)
	var inst = Instance.new()
	root.add_child(inst)
	inst.stage = st
	var lib = Lib.new()
	inst.setup(lib, Graph.to_recipe(Stage.resolve_graph(g)["graph"]), lib.palettes["fire"], cam, 1)
	var spawn_at: Vector3 = st.anchor_at("target:chest", 0.05).origin + Vector3(0, 0.2, 0)
	for t in [0.06, 0.2, 0.4]:
		inst.time = t
		inst._process(0.0)
		var nodes: Array = inst._nodes
		var tip: Vector3 = st.anchor_at("weapon_tip", t).origin
		var p0: Vector3 = (nodes[0][1] as Node3D).global_position
		_check(p0.distance_to(tip) < 0.01, "weapon_tip continuous at %.2f: %.4f m off" % [t, p0.distance_to(tip)])
		var p1: Vector3 = (nodes[1][1] as Node3D).global_transform * Vector3(0, 0.2, 0)  # the sprite's offset
		_check(p1.distance_to(spawn_at) < 0.001, "target:chest spawn at %.2f: %.4f m off" % [t, p1.distance_to(spawn_at)])
		var proj = nodes[2][0]
		var to_world: Vector3 = (nodes[2][1] as Node3D).global_transform * proj.to
		_check(to_world.distance_to(st.anchor_at("target:chest", 0.0).origin) < 0.01, "projectile to on target:chest")
		# facing: the offset turns with the chest's yaw only, so it stays level and points where the chest looks
		var chest: Transform3D = st.anchor_at("chest", 0.0)
		var p3: Vector3 = (nodes[3][1] as Node3D).global_transform * Vector3(0.5, 0, 0)
		var look := Vector3(chest.basis.x.x, 0, chest.basis.x.z).normalized()
		_check(p3.distance_to(chest.origin + look * 0.5) < 0.001, "facing offset in front of the chest (%s)" % p3)
	inst.queue_free()
	cam.queue_free()


## The shared fixture of resolve() (5.4): the same numbers are checked by app/shared's TypeScript twin.
func _test_fixture() -> void:
	var root_dir := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	var cases: Array = JSON.parse_string(FileAccess.get_file_as_string(root_dir.path_join(FIXTURE)))
	for c in cases:
		var r: Dictionary = Stage.resolve_graph(c["graph"])
		var info := Stage.resolve(c["graph"])
		var exp: Dictionary = c["expect"]
		_check(info["role"] == exp["role"], "%s role %s" % [c["name"], info["role"]])
		_check(absf(float(info["preroll"]) - float(exp["preroll"])) < 1e-6, "%s preroll %s" % [c["name"], info["preroll"]])
		_check(absf(float(info["performer"]["start"]) - float(exp["performer_start"])) < 1e-6, "%s performer start %s" % [c["name"], info["performer"]["start"]])
		_check(absf(float(info["target"]["start"]) - float(exp["target_start"])) < 1e-6, "%s target start %s" % [c["name"], info["target"]["start"]])
		var starts := []
		for l in r["graph"]["layers"]:
			starts.append(snappedf(float(l.get("start", 0.0)), 0.000001))
			_check(not l.has("start_at"), "%s start_at left after resolve" % c["name"])
		_check(str(starts) == str(exp["starts"]), "%s starts %s, expected %s" % [c["name"], starts, exp["starts"]])
		_check((r["warnings"] as Array).size() == int(exp["warnings"]), "%s warnings %s" % [c["name"], r["warnings"]])


## The player's guides (the character page): a line and a dot per marker, replaced by the next call, {} clears them.
func _test_guide() -> void:
	var p = load("res://player.tscn").instantiate()
	root.add_child(p)
	await process_frame
	p.set_guide({"lines": [{"points": [[0, 1, 0], [0.5, 1.5, 0], [1, 1, 0]], "color": "#ffffff"}],
		"markers": [{"p": [0.5, 1.5, 0], "color": "#e5534b"}, {"p": [1, 1, 0], "color": "#57c27a"}]})
	_check(p._guide != null and p._guide.get_child_count() == 3, "guide: one line and two dots")
	var dot: MeshInstance3D = p._guide.get_child(1)
	_check(dot.position.is_equal_approx(Vector3(0.5, 1.5, 0)), "guide dot where asked")
	p.set_guide({"lines": [{"points": [[0, 0, 0]]}]})  # one point is no line
	_check(p._guide == null, "guide without anything to draw clears")
	p.set_guide({"markers": [{"p": [0, 0, 0]}]})
	_check(p._guide != null and p._guide.get_child_count() == 1, "guide replaced")
	p.set_guide({})
	_check(p._guide == null, "guide cleared")
	p.queue_free()


## The look-aware grounds (spec 93a): grit and calm bring their own ground, light and backdrop; going back to the meadow
## puts every setting back as built, so a stage that does not ask for them is unchanged.
func _test_grounds() -> void:
	var p = load("res://player.tscn").instantiate()
	root.add_child(p)
	await process_frame
	var g := {"format": "fxgraph", "version": "0.2", "length": 1.0, "impact": 0.3, "role": "strike", "layers": []}
	p._set_graph(g)
	var ground: MeshInstance3D = p._scenery["ground"]
	var built := [ground.material_override, p._sun.light_energy, p._sun.light_color, p._env.ambient_light_energy,
		p._env.ambient_light_color, p._env.background_color, p._rim.visible, p._vignette.visible]
	_check(ground.material_override is StandardMaterial3D, "meadow ground is the plain material")
	var g2 := g.duplicate(true)
	g2["stage"] = {"backdrop": "grit"}
	p._set_graph(g2)
	_check(ground.material_override is ShaderMaterial and int(ground.material_override.get_shader_parameter("mode")) == 0,
		"grit: the stone ground shader")
	_check(p._rim.visible and p._vignette.visible and p._env.background_color.v < 0.05, "grit: rim, vignette, dark backdrop")
	_check(is_equal_approx(p._sun.light_energy, Look.GRIT_SET["sun"]), "grit: its moonlight")
	_check(not (p._scenery["plaza"] as Node3D).visible, "grit: no meadow plaza")
	var g3 := g.duplicate(true)
	g3["stage"] = {"backdrop": "calm"}
	p._set_graph(g3)
	_check(ground.material_override is ShaderMaterial and int(ground.material_override.get_shader_parameter("mode")) == 1,
		"calm: the calm ground shader")
	_check(not p._rim.visible and not p._vignette.visible and p._env.background_color.v > 0.45, "calm: a mid-light sky, no rim or vignette")
	var g5 := g.duplicate(true)
	g5["stage"] = {"backdrop": "calm", "ground": "none"}
	p._set_graph(g5)
	_check(not ground.visible, "calm with ground none hides the ground")
	p._set_graph(g)
	var now := [ground.material_override, p._sun.light_energy, p._sun.light_color, p._env.ambient_light_energy,
		p._env.ambient_light_color, p._env.background_color, p._rim.visible, p._vignette.visible]
	_check(str(now) == str(built) and ground.visible, "back on the meadow every setting is as built")
	p.queue_free()
