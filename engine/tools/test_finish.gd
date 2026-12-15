extends SceneTree
## Engine tests of the finishing passes (spec 93c, fx/fx_finish.gd, docs/finishing.md):
## - `finish` settings: off without the field, every pass with `true`, a pass off or changed by the graph, the look of the
##   style pack;
## - resolve_graph writes the passes as layers and motions, only what the graph does not do itself, within the look's light budget;
## - the camera punch (shake `zoom`), the squash motion, curl flow on smoke and puffs (the same picture every time),
##   smoke dissolve, the grade of each look on the environment and back;
## - the 60 exemplars of the three looks build and play to their end with `finish` on.
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_finish.gd      exit code 0 = all pass

const Stage := preload("res://fx/fx_stage.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Lib := preload("res://fx/fx_library.gd")
const Finish := preload("res://fx/fx_finish.gd")
const Motions := preload("res://fx/fx_motions.gd")
const Look := preload("res://fx/fx_look.gd")
const Light := preload("res://fx/layers/fx_light.gd")

var _bad := 0
var lib
var cam: Camera3D


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


func _init() -> void:
	_run.call_deferred()


func _ex(name: String) -> Dictionary:
	var look := name.split("__")[0]
	return Graph.load_file(ProjectSettings.globalize_path("res://").path_join("../effects/exemplars/%s/%s.fx.json" % [look, name]).simplify_path())


func _types(g: Dictionary) -> Array:
	return (g["layers"] as Array).map(func(l): return str(l["type"]))


func _added(name: String, f) -> Array:
	var g := _ex(name)
	var n := (g["layers"] as Array).size()
	g["finish"] = f
	var r: Dictionary = Stage.resolve_graph(g)
	return [(r["graph"]["layers"] as Array).slice(n), r]


func _run() -> void:
	lib = Lib.new()
	cam = Camera3D.new()
	root.add_child(cam)
	var st = Stage.new()
	root.add_child(st)

	# settings
	_check(Finish.settings({}).is_empty() and not Finish.wanted({"finish": false}), "no finish: no settings")
	var s := Finish.settings({"finish": true, "style_pack": "anime"})
	_check(s["look"] == "anime" and Finish.PASSES.all(func(p): return s[p] != null), "finish true: every pass, the pack's look")
	s = Finish.settings({"finish": {"punch": false, "light": {"rim": 5}, "look": "semi_real"}, "style_pack": "anime"})
	_check(s["punch"] == null and float(s["light"]["rim"]) == 5.0 and s["look"] == "semi_real", "a pass off, a setting changed, another look")
	_check(Finish.look_of("realistic") == "semi_real" and Finish.look_of("dark_fantasy") == "semi_real"
		and Finish.look_of("anime_manga") == "anime" and Finish.look_of("stylized-mobile") == "stylized"
		and Finish.look_of("scifi_hologram") == "stylized", "looks follow the bar's families")

	# nothing changes without finish
	var g0 := _ex("anime__spin_strike")
	var r0: Dictionary = Stage.resolve_graph(g0)
	_check((r0["graph"]["layers"] as Array).size() == (g0["layers"] as Array).size() and (r0["finish"] as Array).is_empty(),
		"without finish the resolved graph has the same layers")

	# anime: the graph has its own hit-stop and shake: a zoom punch and two character lights, no second hit-stop
	var a: Array = _added("anime__spin_strike", true)
	var at: Array = a[0].map(func(l): return str(l["type"]))
	_check(not at.has("impact_frame"), "anime: no second hit-stop where the graph has one")
	var punch: Array = a[0].filter(func(l): return str(l["type"]) == "shake")
	_check(punch.size() == 1 and float(punch[0]["zoom"]) > 0.0 and float(punch[0]["amplitude"]) == 0.0, "anime: a zoom punch")
	var lights: Array = a[0].filter(func(l): return str(l["type"]) == "light")
	_check(lights.size() == 2 and lights.all(func(l): return str(l["anchor"]) == "target:chest" and bool(l.get("only_characters", false))),
		"anime: fill and rim on the target's chest, the characters only")
	# a strike without hit-stop gets the look's freeze at the impact
	var gh := _ex("anime__spin_strike")
	gh["layers"] = (gh["layers"] as Array).filter(func(l): return str(l["type"]) != "impact_frame")
	gh["finish"] = true
	var hl: Array = (Stage.resolve_graph(gh)["graph"]["layers"] as Array).filter(func(l): return str(l["type"]) == "impact_frame")
	_check(hl.size() == 1 and absf(float(hl[0]["hitstop"]) - 0.1) < 0.001 and is_equal_approx(float(hl[0]["start"]), float(gh["impact"])),
		"anime: three frames of freeze at the impact where the graph has none")

	# semi-real: a ground flash, lights that reach the floor, at most 4 lights
	var sr: Array = _added("realistic__heavy_slam", true)
	var sl: Array = sr[0].filter(func(l): return str(l["type"]) == "light")
	_check(sl.any(func(l): return str(l["anchor"]) == "target:ground"), "semi-real: a light flash on the ground")
	_check(sl.all(func(l): return not l.has("only_characters")), "semi-real: the lights reach the floor")
	# fire that burns (spec 96c): no cream ground flash under it, the fill and rim light only the characters
	var fg := _ex("realistic__heavy_slam")
	var nf := (fg["layers"] as Array).size()
	(fg["layers"] as Array).append({"type": "smoke", "fire": 1.0, "start": 0.0, "life": 1.0})
	fg["finish"] = true
	_check(Finish.burns(fg) and not Finish.burns(_ex("realistic__heavy_slam")), "fire: a smoke layer drawn as fire burns")
	var fl: Array = (Stage.resolve_graph(fg)["graph"]["layers"] as Array).slice(nf + 1).filter(func(l): return str(l["type"]) == "light")
	_check(not fl.is_empty() and fl.all(func(l): return str(l["anchor"]) != "target:ground" and bool(l.get("only_characters", false))),
		"semi-real fire: no ground flash, the lights spare the floor")
	fg["finish"] = {"react": {"ground_flash": 5.0}}
	var fs := Finish.settings(fg)
	_check(float(fs["react"]["ground_flash"]) == 5.0 and float(fs["light"]["floor"]) == 0.0, "semi-real fire: a flash the graph sets itself is kept")
	_check(Finish.burns({"layers": [{"type": "mesh", "material": {"flame": {"amount": 1}}}]}), "fire: a flame material burns")
	# the lights fit each look's light budget (perf.ts): what the passes add, next to the effect's own lights at the impact
	_check(Finish.light_budget({"length": 2.0}, "anime") == 2 and Finish.light_budget({"length": 2.0}, "stylized") == 1
		and Finish.light_budget({"length": 0.5}, "semi_real") == 1 and Finish.light_budget({"length": 3.0}, "anime") == 4
		and Finish.light_budget({"length": 3.0, "class": "light"}, "semi_real") == 2
		and Finish.light_budget({"length": 0.5, "tags": ["class_hero"]}, "stylized") == 2, "light budget per look and class")
	var over: Array = []
	var exd := ProjectSettings.globalize_path("res://").path_join("../effects/exemplars").simplify_path()
	for f in Array(DirAccess.get_files_at(exd + "/anime")) + Array(DirAccess.get_files_at(exd + "/realistic")) \
			+ Array(DirAccess.get_files_at(exd + "/stylized")):
		if not f.ends_with(".fx.json"):
			continue
		var r: Array = _added(f.trim_suffix(".fx.json"), true)
		var add: Array = r[0].filter(func(l): return str(l["type"]) == "light")
		if add.is_empty():
			continue
		var gg: Dictionary = r[1]["graph"]
		var look := Finish.look_of(str(gg.get("style_pack", "")))
		var t0 := float(add[0]["start"])
		var shine := Finish._lights_at(gg["layers"], t0, t0 + float(add[0]["life"]))
		if shine > Finish.light_budget(gg, look):
			over.append("%s %d/%d" % [f, shine, Finish.light_budget(gg, look)])
	_check(over.is_empty(), "every finished exemplar keeps its lights in budget %s" % [over])
	var sl1 := sl.map(func(l): return str(l["anchor"]))
	_check(sl1.size() <= 2 and sl1[0] == "target:ground", "semi-real: the ground flash comes first in the budget")
	# secondary motion and dissolve: smoke curls and dissolves, debris bounces
	var rs: Array = (sr[1]["graph"]["layers"] as Array).filter(func(l): return str(l["type"]) == "smoke")
	_check(not rs.is_empty() and rs.all(func(l): return float(l.get("curl", 0.0)) > 0.0 and float(l.get("dissolve", 0.0)) > 0.0),
		"semi-real: every smoke layer curls and dissolves")
	var gt := _ex("realistic__heavy_slam")
	for l in gt["layers"]:
		if str(l["type"]) == "smoke":
			l["curl"] = 0.9
	gt["finish"] = true
	var kept: Array = (Stage.resolve_graph(gt)["graph"]["layers"] as Array).filter(func(l): return str(l["type"]) == "smoke")
	_check(kept.all(func(l): return float(l["curl"]) == 0.9), "a layer's own curl is kept")

	# stylized: the target squashes
	var gs := _ex("stylized__light_hit")
	gs["finish"] = true
	var info := Stage.resolve(gs)
	var mv: Array = info["target"].get("motions", [])
	_check(mv.size() == 1 and str(mv[0]["type"]) == "squash" and float(mv[0]["start"]) == float(gs["impact"]),
		"stylized: a squash motion on the target at the impact")
	var rgs: Dictionary = Stage.resolve_graph(gs)["graph"]
	_check((rgs["stage"]["target"]["motions"] as Array).size() == 1, "resolve_graph writes the squash into the stage")
	var nb := _ex("stylized__buff")
	nb["finish"] = true
	_check(not Stage.resolve(nb)["target"].has("motions"), "a buff gets no hit reaction")
	var bl: Array = (Stage.resolve_graph(nb)["graph"]["layers"] as Array).filter(func(l): return str(l["type"]) == "light")
	_check(bl.size() == 1 and str(bl[0]["anchor"]) == "chest", "a buff lights its performer")

	# a finishing light sits at its anchor and follows it (`follow`); a light without it keeps the old place (its offset
	# from the effect's origin), so every graph before stays the same
	var lg := _ex("anime__spin_strike")
	lg["finish"] = true
	var lr: Dictionary = Stage.resolve_graph(lg)
	st.build(lg)
	var li = Instance.new()
	root.add_child(li)
	li.stage = st
	li.setup(lib, Graph.to_recipe(lr["graph"]), lib.palettes["fire"], cam, 1)
	Instance.fixed_step = 1.0 / 30.0
	while li.time < float(lg["impact"]) + 0.1:
		li._process(0.0)
	Instance.fixed_step = 0.0
	var chest: Vector3 = st.anchor("target:chest").origin
	var near := 0
	for n in li.find_children("*", "Light3D", true, false):
		if (n as Light3D).light_energy > 0.0 and (n as Node3D).global_position.distance_to(chest) < 0.8:
			near += 1
	_check(near == 2, "the fill and rim follow the target's chest (%d near it)" % near)
	li.queue_free()
	var old_l := Light.new()
	old_l.anchor = "target:chest"
	_check(not old_l.follow, "a light without follow keeps its old place")

	# squash motion
	var m := {"type": "squash", "start": 1.0, "end": 1.45, "amount": 0.24, "wobbles": 2.5}
	_check(is_equal_approx(Motions.squash_at(m, 1.0), 0.24) and Motions.squash_at(m, 0.99) == 0.0 and Motions.squash_at(m, 1.46) == 0.0,
		"squash: full at the hit, nothing before or after")
	var stretch := false
	for i in 45:
		if Motions.squash_at(m, 1.0 + i * 0.01) < -0.01:
			stretch = true
	_check(stretch, "squash: springs back past its size (a stretch)")
	var xf := Motions.apply([m], Transform3D.IDENTITY, 1.0, Vector3.RIGHT)
	var sc := xf.basis.get_scale()
	_check(absf(sc.y - 0.76) < 0.001 and absf(sc.x * sc.y * sc.z - 1.0) < 0.001, "squash keeps the volume")
	_check(Motions.problems([m]).is_empty(), "squash is a known motion")

	# camera punch
	var gp := {"format": "fxgraph", "version": "0.2", "length": 1.0, "impact": 0.3, "layers": [
		{"type": "shake", "start": 0.3, "amplitude": 0.0, "zoom": 0.08, "zoom_in": 0.04, "zoom_out": 0.3, "life": 0.4},
		{"type": "impact_frame", "style": "none", "start": 0.3, "hitstop": 0.1, "hitstop_speed": 0.0}]}
	st.build(gp)
	var inst = Instance.new()
	root.add_child(inst)
	inst.stage = st
	inst.setup(lib, Graph.to_recipe(gp), lib.palettes["fire"], cam, 1)
	var sh = inst._nodes[0][0]
	_check(sh.punch(0.0) == 0.0 and is_equal_approx(sh.punch(0.04), 0.08) and sh.punch(0.35) == 0.0, "punch: in, peak, out")
	Instance.fixed_step = 1.0 / 30.0
	var zooms := []
	for i in 22:
		inst._process(0.0)
		zooms.append(inst.cam_zoom)
	Instance.fixed_step = 0.0
	var lo: float = zooms.min()
	_check(lo < 0.94 and lo > 0.9 and is_equal_approx(zooms[0], 1.0), "the instance's camera zoom kicks in at the hit (%.3f)" % lo)
	var frozen := 0
	for i in range(1, zooms.size()):
		if zooms[i] != zooms[i - 1] and zooms[i] < 1.0:
			frozen += 1
	_check(frozen >= 3, "the punch moves on through the freeze (time on screen)")
	inst.queue_free()

	# curl flow and dissolve on smoke: the same picture every time, moved by the flow
	var gc := {"format": "fxgraph", "version": "0.2", "length": 2.0, "layers": [
		{"type": "smoke", "count": 6, "life": 2.0, "curl": 0.6, "dissolve": 0.5}, {"type": "smoke", "count": 6, "life": 2.0},
		{"type": "puff", "count": 4, "life": 1.5, "curl": 0.5}, {"type": "puff", "count": 4, "life": 1.5}]}
	st.build(gc)
	var ic = Instance.new()
	root.add_child(ic)
	ic.stage = st
	ic.setup(lib, Graph.to_recipe(gc), lib.palettes["fire"], cam, 4)
	var sm = ic._nodes[0][0]
	var pf: Dictionary = (ic._nodes[0][1] as Node3D).get_meta("puffs")[0]
	var Curl := preload("res://fx/fx_curl.gd")
	var d1: Vector3 = Curl.drift(func(x: float) -> Vector3: return sm.puff_pos(pf, x), 1.0, 0.6, 1.2, 0.3, float(pf["rot"]))
	var d2: Vector3 = Curl.drift(func(x: float) -> Vector3: return sm.puff_pos(pf, x), 1.0, 0.6, 1.2, 0.3, float(pf["rot"]))
	_check(d1 == d2 and d1.length() > 0.05 and d1.length() < 1.0, "smoke curl: the same drift every time (%.3f m)" % d1.length())
	_check(Curl.drift(func(x: float) -> Vector3: return Vector3.ZERO, 0.0, 0.6, 1.2, 0.3, 1.0) == Vector3.ZERO, "no drift at birth")
	ic.time = 1.3
	ic._process(0.0)
	var mesh: ArrayMesh = (ic._nodes[0][1] as Node3D).get_node("Smoke").mesh
	var cols: PackedColorArray = mesh.surface_get_arrays(0)[Mesh.ARRAY_COLOR] if mesh != null else PackedColorArray()
	var dis := cols.size() > 0 and Array(cols).any(func(c): return c.b > 0.0)
	var mesh2: ArrayMesh = (ic._nodes[1][1] as Node3D).get_node("Smoke").mesh
	var cols2: PackedColorArray = mesh2.surface_get_arrays(0)[Mesh.ARRAY_COLOR] if mesh2 != null else PackedColorArray()
	_check(dis and Array(cols2).all(func(c): return c.b == 0.0), "smoke dissolve reaches the puffs near their end; without it none")
	var pa = ic._nodes[2][0]
	var pb = ic._nodes[3][0]
	var part: Dictionary = (ic._nodes[2][1] as Node3D).get_meta("parts")[1]
	var qa: Array = pa._pose(part, 1.0)
	var qb: Array = pb._pose(part, 1.0)
	_check((qa[0] as Vector3).distance_to(qb[0]) > 0.02 and qa[0] == pa._pose(part, 1.0)[0], "puff curl moves the puff, the same way every time")
	ic.queue_free()

	# the grade of each look, and back
	var e := Environment.new()
	Look.apply(e, {"style_pack": "realistic", "finish": true})
	_check(e.adjustment_enabled and is_equal_approx(e.adjustment_saturation, 1.1) and e.tonemap_mode == Environment.TONE_MAPPER_FILMIC,
		"semi-real grade: filmic, a little more saturation")
	Look.apply(e, {"style_pack": "realistic"})
	_check(not e.adjustment_enabled and is_equal_approx(e.adjustment_saturation, 1.0), "without finish the grade is put back")
	Look.apply(e, {"style_pack": "anime", "finish": true})
	_check(not e.adjustment_enabled, "anime: the grade pass is off by default (it made the green stage louder)")
	Look.apply(e, {"style_pack": "anime", "finish": {"grade": {"on": 1}}})
	_check(e.adjustment_enabled, "a graph can turn it on")

	# every exemplar of the three looks plays to its end with finish on
	var ok := 0
	var n := 0
	var exdir := ProjectSettings.globalize_path("res://").path_join("../effects/exemplars").simplify_path()
	for look in ["anime", "realistic", "stylized"]:
		for f in DirAccess.get_files_at(exdir.path_join(look)):
			if not f.ends_with(".fx.json"):
				continue
			n += 1
			var g: Dictionary = Graph.load_file(exdir.path_join(look).path_join(f))
			g["finish"] = true
			var r: Dictionary = Stage.resolve_graph(g)
			st.build(g)
			var ie = Instance.new()
			root.add_child(ie)
			ie.stage = st
			ie.setup(lib, Graph.to_recipe(r["graph"]), lib.palettes.get(str(g.get("palette", "fire")), lib.palettes["fire"]), cam, 1)
			Instance.fixed_step = 1.0 / 15.0
			var steps := 0
			var ended := [false]
			ie.finished.connect(func(): ended[0] = true)
			while not ended[0] and steps < 200:
				ie._process(0.0)
				steps += 1
			Instance.fixed_step = 0.0
			var g_off: Dictionary = g.duplicate(true)
			g_off.erase("finish")
			if ended[0] and str(r["warnings"]) == str(Stage.resolve_graph(g_off)["warnings"]):
				ok += 1
			else:
				print("     ", f, " steps ", steps, " ", r["warnings"])
			if is_instance_valid(ie):
				ie.free()
	_check(ok == n and n >= 60, "%d of %d exemplars play to their end with finish on, with no new warnings" % [ok, n])

	print("FINISH TEST %s" % ("OK" if _bad == 0 else "%d failed" % _bad))
	quit(1 if _bad > 0 else 0)
