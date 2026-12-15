extends RefCounted
## Finishing passes (spec 93c): what the best games do around an effect that makes it feel finished, tuned per look and
## added in one switch. A graph opts in with the top-level `finish` field (docs/finishing.md):
##   "finish": true                          every pass, with the look's settings
##   "finish": {"punch": false}              every pass but that one
##   "finish": {"light": {"rim": 4.0}}       a pass with some of its settings changed
##   "finish": {"look": "anime"}             another look's settings (else the look of the style pack)
## Without `finish` nothing changes: the graph plays exactly as before.
##
## The passes are written into the graph the player plays (fx_stage.gd resolve_graph), as ordinary layers and stage
## motions an author could have written by hand, so exporters and every capture see the same thing:
## - hitstop: the clock holds for a few frames at the impact (impact_frame `hitstop`, held in time on screen);
## - punch: a camera punch at the impact: a zoom kick (the shake layer's `zoom`) and/or a short shake;
## - react: the struck character reacts: a squash and stretch (stage motion `squash`), a light flash on the ground;
## - light: the effect lights the characters: a warm fill from the side the hit comes from and a rim from behind the
##   target in the palette's hot colour, at the impact (on the performer for buffs and casts with no target);
## - motion: secondary motion: curl-noise flow on smoke, puffs, sparks and spark fields that have none, debris that
##   bounces and settles (and squashes where it lands in the stylized look);
## - dissolve: smoke and puffs are eaten away at the end of their life instead of only fading (smoke `dissolve`, puff
##   `dissolve`, sprite erosion on smoke-like sprites);
## - grade: the look's colour and bloom: tone curve, bloom threshold and strength, and a subtle grade (fx_look.gd).
## A pass adds only what the graph does not do itself: a graph with its own hit-stop gets no second one, a layer with its
## own turbulence keeps it.

const PASSES := ["hitstop", "punch", "react", "light", "motion", "dissolve", "grade"]
const HIT_ROLES := ["strike", "shot", "area", "hit"]
const FPS := 30.0
## At most this many light layers per effect after the light pass (the web player draws 4).
const MAX_LIGHTS := 4
## The light budget of a medium effect per look and the scale per class (app/api/src/agent/perf.ts PERF_BUDGETS and
## PERF_CLASS_SCALE): the light and react passes add only as many lights as fit next to the effect's own lights that
## shine at the impact, so a finished effect stays in its perf budget.
const LIGHT_BUDGET := {"anime": 2, "semi_real": 2, "stylized": 1}
const CLASS_SCALE := {"tick": 0.5, "light": 0.75, "medium": 1.0, "hero": 1.6}
## The CPU piece budget of a medium effect per look (perf.ts cpuParticles): the motion pass gives sparks the curl flow
## only while the effect poses at most half of it on the CPU.
const CPU_BUDGET := {"anime": 250, "semi_real": 160, "stylized": 120}
## Which finishing lights come first when the budget has room for fewer than all: the anime hit is outlined by its rim,
## the semi-real hit lights the ground, the toon hit lights the target's front.
const LIGHT_ORDER := {"anime": ["rim", "fill"], "semi_real": ["ground", "rim", "fill"], "stylized": ["fill", "rim"]}

## Each look's settings per pass. A value of 0 leaves that part out.
const LOOKS := {
	"anime": {
		# a crisp freeze on the hit and a zoom kick: the anime hit
		"hitstop": {"frames": 3.0, "speed": 0.02},
		"punch": {"zoom": 0.07, "zoom_in": 0.04, "zoom_out": 0.35, "shake": 0.0, "shake_time": 0.2},
		"react": {"squash": 0.0, "ground_flash": 0.0},
		"light": {"fill": 0.8, "rim": 2.6, "range": 1.8, "life": 0.45, "color_at": 0.4, "body": 1.4, "floor": 0.0},
		"motion": {"spark_curl": 1.8, "field_curl": 1.2, "smoke_curl": 0.25, "puff_curl": 0.22, "bounce": 0.3,
			"land_squash": 0.0},
		"dissolve": {"smoke": 0.45, "puff": 0.45, "sprite": 1.0},
		"grade": {"on": 0.0, "tonemap": "linear", "exposure": 1.0, "white": 1.0, "glow": 0.9, "glow_full": 0.6, "threshold": 1.0,
			"blend": "screen", "saturation": 1.0, "contrast": 1.0},
	},
	"semi_real": {
		# a short, hard shake and the hit lighting the ground: weight without a freeze
		"hitstop": {"frames": 0.0, "speed": 0.05},
		"punch": {"zoom": 0.0, "zoom_in": 0.03, "zoom_out": 0.3, "shake": 0.05, "shake_time": 0.22},
		"react": {"squash": 0.0, "ground_flash": 7.0},
		"light": {"fill": 3.0, "rim": 4.5, "range": 2.6, "life": 0.5, "color_at": 0.85, "body": 2.0, "floor": 1.0},
		"motion": {"spark_curl": 2.5, "field_curl": 1.6, "smoke_curl": 0.35, "puff_curl": 0.25, "bounce": 0.3,
			"land_squash": 0.0},
		"dissolve": {"smoke": 0.4, "puff": 0.4, "sprite": 1.0},
		"grade": {"on": 1.0, "tonemap": "filmic", "exposure": 1.0, "white": 6.0, "glow": 1.3, "glow_full": 0.8, "threshold": 1.0,
			"blend": "additive", "saturation": 1.1, "contrast": 1.05},
	},
	"stylized": {
		# the target squashes and springs back: the toon hit
		"hitstop": {"frames": 0.0, "speed": 0.05},
		"punch": {"zoom": 0.0, "zoom_in": 0.03, "zoom_out": 0.3, "shake": 0.0, "shake_time": 0.2},
		"react": {"squash": 0.24, "squash_time": 0.45, "wobbles": 2.5, "ground_flash": 0.0},
		"light": {"fill": 1.0, "rim": 2.2, "range": 1.7, "life": 0.4, "color_at": 0.4, "body": 1.0, "floor": 0.0},
		"motion": {"spark_curl": 1.0, "field_curl": 0.8, "smoke_curl": 0.15, "puff_curl": 0.15, "bounce": 0.35,
			"land_squash": 0.3},
		"dissolve": {"smoke": 0.35, "puff": 0.0, "sprite": 1.0},
		"grade": {"on": 0.0, "tonemap": "linear", "exposure": 1.0, "white": 1.0, "glow": 0.5, "glow_full": 0.35, "threshold": 1.25,
			"blend": "screen", "saturation": 1.0, "contrast": 1.0},
	},
}

## Sprite textures that read as smoke, dust or cloud: the dissolve pass erodes them at the end of their life.
const SMOKY := ["smoke", "cloud", "dust", "puff", "mist", "steam", "fog", "fb_"]


## The finishing look of a style pack: the budget families of the bar (app/api/src/agent/perf.ts perfStyleOf).
static func look_of(pack: String) -> String:
	if pack.begins_with("anime"):
		return "anime"
	if pack == "realistic" or pack == "dark_fantasy" or pack.begins_with("semi"):
		return "semi_real"
	return "stylized"


## True when graph `g` asks for finishing at all.
static func wanted(g: Dictionary) -> bool:
	var f = g.get("finish", null)
	return (f is bool and f) or f is Dictionary


## The settings of every pass for graph `g`: {"look": name, pass: settings or null (off)}; {} without `finish`.
static func settings(g: Dictionary) -> Dictionary:
	if not wanted(g):
		return {}
	var f = g["finish"]
	var look := look_of(str(g.get("style_pack", "")))
	if f is Dictionary and str(f.get("look", "")) in LOOKS:
		look = str(f["look"])
	var base: Dictionary = LOOKS[look]
	var out := {"look": look}
	for p in PASSES:
		var s: Dictionary = (base[p] as Dictionary).duplicate()
		var o = f.get(p, true) if f is Dictionary else true
		if o is bool and not o:
			out[p] = null
			continue
		if o is Dictionary:
			for k in o:
				if s.has(k) and (o[k] is float or o[k] is int):
					s[k] = float(o[k])
				elif s.has(k) and o[k] is String and s[k] is String:
					s[k] = o[k]
		out[p] = s
	# fire that burns on the ground (spec 96c): the semi-real ground flash and the floor light of the fill and rim are
	# a strong cream light under the impact, which washes flames and their pool to cream from the iso camera; the
	# rerun turned them off by hand on every fire effect. With fire in the graph the flash is left out and the fill and
	# rim light only the characters, unless the graph's finish sets them itself.
	if look == "semi_real" and burns(g):
		var fd: Dictionary = f if f is Dictionary else {}
		var r = fd.get("react", true)
		if out["react"] != null and not (r is Dictionary and r.has("ground_flash")):
			out["react"]["ground_flash"] = 0.0
		var li = fd.get("light", true)
		if out["light"] != null and not (li is Dictionary and li.has("floor")):
			out["light"]["floor"] = 0.0
	return out


## True when graph `g` has fire that burns: a smoke layer drawn as fire (`fire`) or a flame material (spec 96a).
static func burns(g: Dictionary) -> bool:
	for l in g.get("layers", []):
		if not l is Dictionary:
			continue
		if str(l.get("type", "")) == "smoke" and float(l.get("fire", 0.0)) > 0.0:
			return true
		var m = l.get("material", null)
		if m is Dictionary and m.get("flame", null) is Dictionary and float((m["flame"] as Dictionary).get("amount", 0.0)) > 0.0:
			return true
	return false


## True when the grade pass is on for `g` (fx_look.gd applies it to the environment).
static func grade_on(g: Dictionary) -> bool:
	var s := settings(g)
	return not s.is_empty() and s["grade"] != null and float(s["grade"].get("on", 1.0)) > 0.0


static func _v3(a) -> Vector3:
	if a is Array and a.size() >= 3:
		return Vector3(float(a[0]), float(a[1]), float(a[2]))
	return Vector3.ZERO


static func _arr(v: Vector3) -> Array:
	return [snappedf(v.x, 0.0001), snappedf(v.y, 0.0001), snappedf(v.z, 0.0001)]


## Writes the finishing passes into `out`, the graph as resolve_graph() plays it (start_at resolved), with `info` the
## resolved stage (fx_stage.gd resolve). Returns the notes of what was added, one line each.
static func apply(out: Dictionary, info: Dictionary) -> Array:
	var s := settings(out)
	if s.is_empty():
		return []
	var notes: Array = []
	var layers: Array = out.get("layers", [])
	var impact := float(out.get("impact", 0.0))
	var length := float(out.get("length", 1.0))
	var role := str(info.get("role", ""))
	var tgt: Dictionary = info.get("target", {})
	var perf: Dictionary = info.get("performer", {})
	var target_shown := str(tgt.get("shown", tgt.get("character", "none"))) != "none"
	var perf_shown := str(perf.get("shown", perf.get("character", "none"))) != "none"
	var hit := role in HIT_ROLES and target_shown and impact > 0.0
	var types := {}
	for l in layers:
		if l is Dictionary:
			types[str(l.get("type", ""))] = int(types.get(str(l.get("type", "")), 0)) + 1
	# the line the hit comes along, on the floor: from the performer to the target (+X when they stand together)
	var tp := _v3(tgt.get("position", [0, 0, 0]))
	var pp := _v3(perf.get("position", [-1.1, 0, 0]))
	var d := Vector3(tp.x - pp.x, 0.0, tp.z - pp.z)
	d = d.normalized() if d.length() > 0.05 else Vector3.RIGHT
	var side := Vector3(-d.z, 0.0, d.x)  # +Z for a hit along +X: the side the views look from

	if hit and s["hitstop"] != null and float(s["hitstop"]["frames"]) > 0.0 and not _has_hitstop(layers):
		layers.append({"type": "impact_frame", "style": "none", "start": snappedf(impact, 0.000001),
			"hitstop": snappedf(float(s["hitstop"]["frames"]) / FPS, 0.0001),
			"hitstop_speed": float(s["hitstop"]["speed"]), "life": 0.15})
		notes.append("hitstop: holds %d frames at the impact" % int(s["hitstop"]["frames"]))

	if hit and s["punch"] != null:
		var pz := float(s["punch"]["zoom"])
		var sh := float(s["punch"]["shake"]) if int(types.get("shake", 0)) == 0 else 0.0
		if pz > 0.0 or sh > 0.0:
			var l := {"type": "shake", "start": snappedf(impact, 0.000001), "amplitude": sh,
				"life": maxf(float(s["punch"]["shake_time"]), float(s["punch"]["zoom_in"]) + float(s["punch"]["zoom_out"]))}
			if sh > 0.0:
				l["frequency"] = 34.0
			if pz > 0.0:
				l["zoom"] = pz
				l["zoom_in"] = float(s["punch"]["zoom_in"])
				l["zoom_out"] = float(s["punch"]["zoom_out"])
			layers.append(l)
			notes.append("punch: %s%s" % ["zoom %.0f %%" % (pz * 100.0) if pz > 0.0 else "",
				(", " if pz > 0.0 and sh > 0.0 else "") + ("shake %.2f" % sh if sh > 0.0 else "")])

	if hit and s["react"] != null and float(s["react"]["squash"]) > 0.0:
		notes.append("react: the target squashes by %.0f %%" % (float(s["react"]["squash"]) * 100.0))

	# the lights at the impact: the ground flash (react) and the fill and rim on the target (light), in the look's order,
	# as many as fit the light budget next to the effect's own lights that shine then
	var budget := light_budget(out, str(s["look"]))
	var t0 := maxf(impact - 0.02, 0.0)
	var c: Dictionary = s["light"] if s["light"] != null else {}
	var room := mini(budget - _lights_at(layers, t0, t0 + float(c.get("life", 0.5))), MAX_LIGHTS - int(types.get("light", 0)))
	if hit:
		var want := {}
		if s["react"] != null and float(s["react"]["ground_flash"]) > 0.0:
			want["ground"] = {"type": "light", "follow": true, "anchor": "target:ground", "start": snappedf(impact, 0.000001),
				"offset": _arr(-d * 0.35 + Vector3.UP * 0.25), "energy": float(s["react"]["ground_flash"]), "light_range": 3.2,
				"pop": 0.01, "decay": 0.55, "life": 0.32, "color_at": 0.9}
		if s["light"] != null:
			# a fill on the camera's side of the target, a rim from behind it (both close to the target and
			# short-ranged, so the performer a metre away is not lit by them)
			var parts := {"fill": [-d * 0.2 + side * 0.5 + Vector3.UP * 0.1, 0.6],
				"rim": [d * 0.45 - side * 0.45 + Vector3.UP * 0.3, 1.0]}
			for k in parts:
				if float(c[k]) <= 0.0:
					continue
				want[k] = {"type": "light", "follow": true, "anchor": "target:chest", "start": snappedf(t0, 0.000001),
					"offset": _arr(parts[k][0]), "energy": float(c[k]),
					"light_range": snappedf(float(c["range"]) * float(parts[k][1]), 0.0001), "pop": 0.03, "decay": 0.6,
					"life": float(c["life"]), "color_at": float(c["color_at"])}
				if float(c.get("floor", 1.0)) <= 0.0:
					want[k]["only_characters"] = true
		var added: Array = []
		var left: Array = []
		for k in LIGHT_ORDER[str(s["look"])]:
			if not want.has(k):
				continue
			if added.size() < room:
				layers.append(want[k])
				added.append(k)
			else:
				left.append(k)
		var words := {"ground": "a light flash on the ground", "fill": "a fill on the target", "rim": "a rim on the target"}
		for k in added:
			notes.append(("react: " if k == "ground" else "light: ") + str(words[k]) + " at the impact")
		if not left.is_empty():
			notes.append("light: no room in the light budget (%d) for %s; the effect's own lights light the figures"
				% [budget, ", ".join(left.map(func(k): return words[k]))])
	elif s["light"] != null and perf_shown and float(c["body"]) > 0.0 and int(types.get("light", 0)) == 0 and room > 0:
		# a buff or a cast with no light of its own: the effect lights its own character softly for its body
		var b0 := maxf(impact - 0.1, 0.0)
		layers.append({"type": "light", "follow": true, "anchor": "chest", "start": snappedf(b0, 0.000001),
			"offset": _arr(Vector3(0.45, 0.3, 0.55)), "energy": float(c["body"]), "light_range": float(c["range"]),
			"pop": 0.12, "hold": snappedf(maxf((length - b0) * 0.35, 0.0), 0.0001), "decay": 0.5,
			"life": snappedf(maxf((length - b0) * 0.85, 0.2), 0.0001), "color_at": float(c["color_at"])})
		if float(c.get("floor", 1.0)) <= 0.0:
			layers[-1]["only_characters"] = true
		notes.append("light: the effect lights the performer")

	if s["motion"] != null:
		var m: Dictionary = s["motion"]
		var n := 0
		var cpu_room := cpu_pieces(layers) <= 0.5 * cpu_budget(out, str(s["look"]))
		for l in layers:
			if not l is Dictionary:
				continue
			match str(l.get("type", "")):
				"smoke":
					if float(m["smoke_curl"]) > 0.0 and float(l.get("curl", 0.0)) == 0.0:
						l["curl"] = float(m["smoke_curl"])
						n += 1
				"puff":
					if float(m["puff_curl"]) > 0.0 and float(l.get("curl", 0.0)) == 0.0:
						l["curl"] = float(m["puff_curl"])
						n += 1
				"sparks":
					# slow pieces (embers, motes) drift on the flow. Fast streaks are left as they are: a waver on them
					# did not show at speed and cost CPU time (docs/finishing.md); so are embers of an effect that
					# already poses many pieces on the CPU, where the flow would cost more than its CPU budget allows.
					var slow := float(l.get("speed_max", 6.0)) <= 4.0 or float(l.get("gravity", 9.0)) <= 3.0
					if float(m["spark_curl"]) > 0.0 and float(l.get("turbulence", 0.0)) == 0.0 and slow \
							and (bool(l.get("gpu", false)) or cpu_room):
						l["turbulence"] = float(m["spark_curl"])
						l["turbulence_scale"] = 0.9
						n += 1
				"spark_field":
					if float(m["field_curl"]) > 0.0 and float(l.get("turbulence", 0.0)) == 0.0:
						l["turbulence"] = float(m["field_curl"])
						n += 1
				"debris":
					if float(l.get("bounce", 0.35)) < float(m["bounce"]):
						l["bounce"] = float(m["bounce"])
						n += 1
					if float(m["land_squash"]) > 0.0 and bool(l.get("toon", false)) and float(l.get("land_squash", 0.0)) == 0.0:
						l["land_squash"] = float(m["land_squash"])
						n += 1
		if n > 0:
			notes.append("motion: %d layers get curl flow, bounce or landing squash" % n)

	if s["dissolve"] != null:
		var ds: Dictionary = s["dissolve"]
		var n := 0
		for l in layers:
			if not l is Dictionary:
				continue
			match str(l.get("type", "")):
				"smoke":
					if float(ds["smoke"]) > 0.0 and float(l.get("dissolve", 0.0)) == 0.0:
						l["dissolve"] = float(ds["smoke"])
						n += 1
				"puff":
					if float(ds["puff"]) > 0.0 and float(l.get("dissolve", 0.0)) == 0.0 and float(l.get("shrink", 0.35)) < 0.5:
						l["dissolve"] = float(ds["puff"])
						n += 1
				"sprite":
					if float(ds["sprite"]) > 0.0 and _smoky(l) and float(l.get("erosion_to", 0.0)) == 0.0 \
							and float(l.get("erosion_from", 0.0)) == 0.0 and not bool(l.get("additive", false)):
						l["erosion_to"] = float(ds["sprite"])
						l["erosion_ease"] = 0.3  # bites late in the life
						n += 1
		if n > 0:
			notes.append("dissolve: %d layers erode at the end of their life" % n)

	if s["grade"] != null and float(s["grade"].get("on", 1.0)) > 0.0:
		notes.append("grade: the %s look's tone curve, bloom and grade" % str(s["look"]))
	out["layers"] = layers
	return notes


## The target's hit reaction (react pass): a squash and stretch motion at the impact, added to the resolved target
## slot `targ` (fx_stage.gd resolve), unless it has one. The stage and resolve_graph both read it from there.
static func react_motions(g: Dictionary, role: String, targ: Dictionary) -> void:
	var s := settings(g)
	if s.is_empty() or s["react"] == null or float(s["react"]["squash"]) <= 0.0:
		return
	var impact := float(g.get("impact", 0.0))
	if not (role in HIT_ROLES) or impact <= 0.0 or str(targ.get("shown", targ.get("character", "none"))) == "none":
		return
	var moves: Array = (targ["motions"] as Array).duplicate(true) if targ.get("motions") is Array else []
	if moves.any(func(m): return m is Dictionary and str(m.get("type", "")) == "squash"):
		return
	moves.append({"type": "squash", "start": snappedf(impact, 0.000001),
		"end": snappedf(impact + float(s["react"].get("squash_time", 0.45)), 0.000001),
		"amount": float(s["react"]["squash"]), "wobbles": float(s["react"].get("wobbles", 2.0))})
	targ["motions"] = moves


## The light budget of graph `g` in look `look`: the look's lights scaled by the effect's class, rounded up, at least 1
## (app/api/src/agent/perf.ts perfBudget; the class from `class`, a `class_*` tag, else the length).
static func light_budget(g: Dictionary, look: String) -> int:
	return maxi(1, ceili(float(LIGHT_BUDGET.get(look, 1)) * float(CLASS_SCALE[class_of(g)]) - 0.000001))


## The perf class of graph `g`: its `class`, else a `class_*` tag, else by its length (perf.ts perfClassOf).
static func class_of(g: Dictionary) -> String:
	var cls := str(g.get("class", ""))
	if not CLASS_SCALE.has(cls):
		cls = ""
		for t in g.get("tags", []):
			if str(t).begins_with("class_") and CLASS_SCALE.has(str(t).trim_prefix("class_")):
				cls = str(t).trim_prefix("class_")
				break
	if cls == "":
		var n := float(g.get("length", 1.0))
		cls = "tick" if n <= 0.6 else ("light" if n <= 1.2 else ("medium" if n <= 2.5 else "hero"))
	return cls


## The CPU piece budget of graph `g` in look `look` (perf.ts PERF_BUDGETS cpuParticles, scaled by the class).
static func cpu_budget(g: Dictionary, look: String) -> float:
	return float(CPU_BUDGET.get(look, 120)) * float(CLASS_SCALE[class_of(g)])


## How many pieces the layers pose on the CPU every frame (sparks, smoke, puffs and debris not on the GPU path).
static func cpu_pieces(layers: Array) -> int:
	var n := 0
	for l in layers:
		if l is Dictionary and str(l.get("type", "")) in ["sparks", "smoke", "puff", "debris"] and not bool(l.get("gpu", false)):
			n += int(l.get("count", 12))
	return n


## How many light layers of `layers` shine at some time between `a` and `b` (the perf meter counts the lights of a frame).
static func _lights_at(layers: Array, a: float, b: float) -> int:
	var n := 0
	for l in layers:
		if l is Dictionary and str(l.get("type", "")) == "light":
			var st := float(l.get("start", 0.0))
			if st < b and st + float(l.get("life", 0.5)) > a:
				n += 1
	return n


static func _has_hitstop(layers: Array) -> bool:
	for l in layers:
		if l is Dictionary and str(l.get("type", "")) == "impact_frame" and float(l.get("hitstop", 0.0)) > 0.0:
			return true
	return false


static func _smoky(l: Dictionary) -> bool:
	var tex = l.get("textures", ["glow"])
	if not (tex is Array or tex is PackedStringArray):
		return false
	for t in tex:
		for k in SMOKY:
			if str(t).to_lower().contains(k):
				return true
	return false
