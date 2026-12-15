extends Node3D
## The stage of an effect (docs/fxgraph-0.2.md, sections 2 to 5): who stands where and what they do while the effect
## plays. Built from the graph's `stage`, or from its `role`, or (role inferred from the archetype tag) automatically.
## Characters are posed as a pure function of effect time: pose(t) gives the same picture for the same t.
##
## The stage is preview only. It never changes the effect's layers: with the default `anchor: none` every layer plays
## in effect space exactly as in format 0.1.

const Mannequin := preload("res://fx/fx_mannequin.gd")
const Character := preload("res://fx/fx_character.gd")
const Look := preload("res://fx/fx_look.gd")
const Motions := preload("res://fx/fx_motions.gd")
const Finish := preload("res://fx/fx_finish.gd")

const ROLES := ["strike", "cast", "shot", "hit", "area", "buff"]
const BACKDROPS := ["meadow", "dark", "neutral", "grit", "calm"]
const GROUNDS := ["meadow", "dark", "neutral", "grit", "calm", "none"]
const EVENTS := ["windup", "contact", "release", "recover"]
const CHARACTERS := ["default:fighter", "default:target"]
const ANCHOR_NAMES := ["root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip",
	"foot_l", "foot_r"]
const ANCHOR_INFO := {
	"root": "the character's root, on the ground; moves with the animation",
	"ground": "the hips projected onto the ground",
	"hips": "hip / pelvis", "chest": "upper chest", "head": "middle of the head",
	"hand_l": "left palm", "hand_r": "right palm",
	"weapon_grip": "grip of the held weapon", "weapon_tip": "tip of the held weapon",
	"foot_l": "ball of the left foot", "foot_r": "ball of the right foot",
}
## preview only: the windup before effect time 0 is shown for at most this long
const PREROLL_MAX := 1.0
## the shot and area performer stands where today's projectiles start
const FAR := [-3.4, 0.0, 1.6]

## Archetype tag (first entry of `tags`) -> role (2.1).
const ROLE_BY_TAG := {
	"melee_hit": "strike", "heavy_slam": "strike", "projectile": "shot", "aoe_blast": "area",
	"lightning_strike": "area", "coin_burst": "area", "buff_aura": "buff", "shield_dome": "buff", "heal_pulse": "buff",
	"level_up": "buff", "summon": "cast", "death_poof": "hit", "stun_stars": "hit",
	"ev_jab": "strike", "ev_club": "strike", "ev_piggy_ram": "strike",
	"hero_blast3d": "area", "hero_slam3d": "strike", "hero_poof3d": "hit", "hero_meteor_shower": "area",
	"hero_inferno_nova": "area", "hero_lava_fissure": "area", "hero_tornado": "area", "hero_frost_prison": "area",
	"hero_blizzard": "area", "hero_real_blizzard": "area", "hero_chain_lightning": "cast", "hero_thunderstorm": "area",
	"hero_divine_judgment": "area", "hero_void_rift": "area", "hero_plague_cloud": "area", "hero_arcane_barrage": "cast",
	"hero_thorn_eruption": "area", "hero_treasure_fountain": "area",
	"hero_game_dodo_blessing": "buff", "hero_game_frost_clerk": "cast", "hero_game_interest_beam": "cast",
	"hero_game_balloon_pop": "hit", "hero_game_heal_storm": "buff", "hero_game_whirl": "strike",
	"hero_game_piggy_shell": "buff", "hero_game_minicube_jabs": "strike", "hero_game_vault_leap": "strike",
	"hero_game_gold_rain": "area", "hero_game_heal_warden": "buff", "hero_game_archer_duo": "shot",
	"hero_game_shield_break": "hit", "hero_game_megacube_ram": "strike", "hero_game_pyro_fireball": "shot",
	"hero_game_golem_slam": "strike", "hero_game_heal_paladin": "buff", "hero_game_dash_courier": "strike",
	"hero_game_sky_plasma": "area", "hero_game_piggy_jump": "strike", "hero_game_skeleton_smash": "strike",
}
## Tags that pick a different default move than the role's.
const HEAVY_TAGS := ["heavy_slam", "hero_slam3d", "hero_game_golem_slam", "hero_game_skeleton_smash",
	"hero_game_megacube_ram", "hero_game_vault_leap", "hero_game_piggy_jump"]
const SPIN_TAGS := ["hero_game_whirl"]
const KNOCKDOWN_TAGS := ["death_poof", "hero_poof3d"]

## User characters added at run time (fxPlayer.addCharacter): "asset:<id>" -> {scene, info, mapping, events}.
static var user_characters := {}


## Loads a user character from .glb bytes. `options`: {mapping: {anchor: bone}, loop: {animation: bool},
## events: {animation: {event: s}}}.
## Returns the report fxPlayer.characters shows: {id, ok, animations, bones, anchors, warnings} or {id, ok: false, error}.
static func add_user_character(id: String, bytes: PackedByteArray, options: Dictionary) -> Dictionary:
	var key := id if id.begins_with("asset:") else "asset:" + id
	var r := Character.parse(bytes)
	if not r["ok"]:
		user_characters.erase(key)
		return {"id": key, "ok": false, "error": r["error"]}
	var info: Dictionary = r["info"]
	var mapping: Dictionary = options.get("mapping", {}) if options.get("mapping") is Dictionary else {}
	var anchors := {}
	var warnings: Array = info["warnings"]
	for a in Character.BONE_ANCHORS:
		if mapping.has(a) and str(mapping[a]) in info["bones"]:
			anchors[a] = str(mapping[a])
		elif mapping.has(a) and not info["bones"].is_empty():
			anchors[a] = str(mapping[a])  # the loader may have renamed it; the character resolves it by name
		elif a in ["weapon_grip", "weapon_tip"]:
			anchors[a] = "estimated"
		else:
			anchors[a] = "bounds" if info["static"] else "missing"
			if not info["static"]:
				warnings.append("%s has no bone; it is estimated from the bounds" % a)
	var events: Dictionary = options.get("events", {}) if options.get("events") is Dictionary else {}
	var loops = options.get("loop", {})
	if loops is Dictionary:  # the app decides which animations loop (glTF has no flag for it)
		for a in loops:
			if info["animations"].has(a):
				info["animations"][a]["loop"] = bool(loops[a])
	user_characters[key] = {"scene": r["scene"], "info": info, "mapping": mapping, "events": events}
	return {"id": key, "ok": true, "animations": info["animations"].keys(), "bones": info["bones"].size(),
		"height": info["height"], "anchors": anchors, "warnings": warnings}


## Moves of a character: name -> {length, loop, weapon, events}.
static func moves_of(character: String) -> Dictionary:
	if user_characters.has(character):
		var u: Dictionary = user_characters[character]
		var out := {}
		for a in u["info"]["animations"]:
			var d: Dictionary = u["info"]["animations"][a]
			var ev = u["events"].get(a, {})
			out[a] = {"length": d["length"], "loop": d["loop"], "weapon": false, "events": ev if ev is Dictionary else {}}
		return out
	return Mannequin.MOVES


## What the stage shows and why (Automatic in the app), and every slot after defaults and alignment.
var info: Dictionary = {}
var _slots: Array = []  # [slot dict, slot node, mannequin or null, direction away from the other slot]
var _legacy: Array = []


## Role of the effect: `role`, else from the archetype tag, else `shot` with a projectile layer, else `hit`.
static func role_of(g: Dictionary) -> Dictionary:
	var r := str(g.get("role", ""))
	if r in ROLES:
		return {"role": r, "from": "role"}
	var tags: Array = g.get("tags", [])
	var tag := str(tags[0]) if tags.size() > 0 else ""
	if ROLE_BY_TAG.has(tag):
		return {"role": ROLE_BY_TAG[tag], "from": "tag", "tag": tag}
	if tag.begins_with("ev_") and tag.ends_with("_hit"):
		return {"role": "hit", "from": "tag", "tag": tag}
	for l in g.get("layers", []):
		if str(l.get("type", "")) == "projectile":
			return {"role": "shot", "from": "projectile layer"}
	return {"role": "hit", "from": "fallback"}


## When the bolt leaves the hand: the earliest projectile (or low lightning) layer, else `impact` (5.2).
static func launch_time(g: Dictionary) -> float:
	var t := INF
	for l in g.get("layers", []):
		var kind := str(l.get("type", ""))
		var from = l.get("from", [-3, 1.2, 1.5] if kind == "projectile" else [0, 6, 0])
		if kind == "projectile" or (kind == "lightning" and float(from[1]) < 3.0):
			t = minf(t, float(l.get("start", 0.0)))
	return float(g.get("impact", 0.0)) if t == INF else t


## The two slots with role defaults (3.3) overridden by `stage`, events and automatic start times (5.2).
static func resolve(g: Dictionary) -> Dictionary:
	var ri := role_of(g)
	var role: String = ri["role"]
	var tags: Array = g.get("tags", [])
	var tag := str(tags[0]) if tags.size() > 0 else ""
	var heavy := tag in HEAVY_TAGS or str(g.get("class", "")) == "heavy"
	var impact := float(g.get("impact", 0.0))
	var perf := {}
	var targ := {}
	match role:
		"strike":
			perf = {"character": "default:fighter", "animation": "strike_spin" if tag in SPIN_TAGS else ("strike_heavy" if heavy else "strike_light"),
				"position": [-1.1, 0, 0], "sync": "contact", "sync_time": impact}
			targ = {"character": "default:target", "animation": "hit_heavy" if heavy else "hit_light", "position": [0, 0, 0]}
		"shot":
			perf = {"character": "default:fighter", "animation": "shoot", "position": FAR, "sync": "release", "sync_time": launch_time(g)}
			targ = {"character": "default:target", "animation": "hit_light", "position": [0, 0, 0]}
		"cast":
			perf = {"character": "default:fighter", "animation": "cast", "position": [0, 0, 0], "sync": "release", "sync_time": launch_time(g)}
			targ = {"character": "none", "animation": "hit_light", "position": [3.4, 0, -1.6]}
		"area":
			perf = {"character": "default:fighter", "animation": "cast", "position": FAR, "sync": "release", "sync_time": launch_time(g)}
			targ = {"character": "default:target", "animation": "hit_heavy", "position": [0, 0, 0]}
		"hit":
			perf = {"character": "none", "animation": "strike_light", "position": [-1.1, 0, 0], "sync": "contact", "sync_time": impact}
			targ = {"character": "default:target", "animation": "knockdown" if tag in KNOCKDOWN_TAGS else "hit_light", "position": [0, 0, 0]}
		_:  # buff
			perf = {"character": "default:fighter", "animation": "idle", "position": [0, 0, 0]}
			targ = {"character": "none", "animation": "hit_light", "position": [1.1, 0, 0]}
	targ["sync"] = "contact"
	targ["sync_time"] = impact
	var st = g.get("stage", {})
	if not st is Dictionary:
		st = {}
	var warnings: Array = []
	for pair in [[perf, st.get("performer", {})], [targ, st.get("target", {})]]:
		var s: Dictionary = pair[0]
		var o = pair[1]
		if not o is Dictionary:
			continue
		for k in ["character", "animation", "start", "speed", "position", "facing", "events", "scale", "pull", "motions"]:
			if o.has(k) and o[k] != null:
				s[k] = o[k]
	# facing: towards the other slot unless given
	for pair in [[perf, targ, 0.0], [targ, perf, 180.0]]:
		var s: Dictionary = pair[0]
		if s.has("facing"):
			continue
		var a := _v3(s["position"])
		var b := _v3(pair[1]["position"])
		var d := b - a
		s["facing"] = pair[2] if Vector2(d.x, d.z).length() < 0.01 else snappedf(rad_to_deg(atan2(-d.z, d.x)), 0.01)
	var preroll := 0.0
	for si in 2:
		var s: Dictionary = [perf, targ][si]
		var ch := str(s["character"])
		if user_characters.has(ch):
			s["shown"] = ch
		elif ch.begins_with("asset:"):
			warnings.append("character %s is not loaded in this build; the default is shown" % ch)
			s["shown"] = "default:target" if si == 1 else "default:fighter"
		elif ch in CHARACTERS:
			s["shown"] = ch
		elif ch == "none":
			s["shown"] = "none"
		else:
			warnings.append("unknown character '%s'" % ch)
			s["shown"] = "none"
		var moves := moves_of(str(s["shown"]))
		var anim := str(s["animation"])
		if not moves.has(anim):
			var fallback: String = "idle" if moves.has("idle") else (str(moves.keys()[0]) if not moves.is_empty() else "")
			if str(s["shown"]) != "none":
				warnings.append("unknown animation '%s'; %s is played" % [anim, fallback if fallback != "" else "the rest pose"])
			anim = fallback
			s["animation"] = anim
		var move: Dictionary = moves.get(anim, {"length": 0.0, "loop": false, "events": {}})
		s["loop"] = bool(move.get("loop", false))
		s["has_idle"] = moves.has("idle")
		var ev: Dictionary = (move["events"] as Dictionary).duplicate()
		if s.get("events") is Dictionary:
			for e in s["events"]:
				ev[e] = float(s["events"][e])
		s["events"] = ev
		s["speed"] = maxf(0.01, float(s.get("speed", 1.0)))
		s["length"] = move["length"]
		if not s.has("start"):
			var sync := str(s.get("sync", ""))
			if sync != "" and ev.has(sync):
				s["start"] = snappedf(float(s["sync_time"]) - float(ev[sync]) / float(s["speed"]), 0.000001)
			else:
				s["start"] = 0.0
		s["start"] = float(s["start"])
		if s["shown"] != "none":
			preroll = maxf(preroll, -float(s["start"]))
	if Finish.wanted(g):  # finishing (spec 93c): the target's hit reaction, a stage motion
		Finish.react_motions(g, role, targ)
	var why := _why(role, perf, targ)
	var bd0 := default_backdrop(g)
	return {"role": role, "role_from": ri["from"], "why": why, "performer": perf, "target": targ,
		"preroll": snappedf(minf(PREROLL_MAX, preroll), 0.000001),
		"backdrop": str(st.get("backdrop", bd0)) if str(st.get("backdrop", bd0)) in BACKDROPS else "meadow",
		"ground": _ground(st, bd0), "warnings": warnings}


## The backdrop a graph gets when its stage names none: the dark set for the realistic pack (and the packs built on its
## look), the meadow else.
static func default_backdrop(g: Dictionary) -> String:
	return "dark" if Look.is_realistic(g) else "meadow"


static func _ground(st: Dictionary, bd0 := "meadow") -> String:
	var b := str(st.get("backdrop", bd0))
	var gr := str(st.get("ground", b))
	return gr if gr in GROUNDS else ("meadow" if not b in BACKDROPS else b)


static func _why(role: String, perf: Dictionary, targ: Dictionary) -> String:
	var p := "fighter %s" % str(perf["animation"]).replace("_", " ") if str(perf["character"]) != "none" else "no performer"
	var t := "target %s" % str(targ["animation"]).replace("_", " ") if str(targ["character"]) != "none" else "no target"
	return "%s: %s, %s" % [role, p, t]


## The graph with every layer's `start_at` resolved to plain seconds (5.4): what exporters read and what the player
## plays. A resolved start below 0 becomes 0. `stage` is written out with every slot's start and events. The input is
## not changed. Returns {graph, warnings}.
static func resolve_graph(g: Dictionary) -> Dictionary:
	var out: Dictionary = g.duplicate(true)
	var info := resolve(g)
	var warnings: Array = []
	var length := float(g.get("length", 1.0))
	var layers: Array = out.get("layers", [])
	for i in layers.size():
		var l: Dictionary = layers[i]
		if not l.has("start_at"):
			continue
		if str(l.get("spawn_from", "")) != "":  # a spawned layer's start counts from its event
			l.erase("start_at")
			continue
		var at := str(l["start_at"])
		var t := start_of(info, float(g.get("impact", 0.0)), at, float(l.get("start", 0.0)))
		l.erase("start_at")
		if t < 0.0:
			warnings.append("layer %d starts %.3f s before the effect; set to 0" % [i, -t])
			t = 0.0
		elif t > length:
			warnings.append("layer %d starts after the end of the effect (%.3f s)" % [i, t])
		if absf(t) > 0.0000005:
			l["start"] = snappedf(t, 0.000001)
		else:
			l.erase("start")
	if not layers.is_empty() and (g.has("stage") or _uses_events(g)):
		var st := {}
		for key in ["performer", "target"]:
			var s: Dictionary = info[key]
			st[key] = {"character": s["character"], "animation": s["animation"], "start": s["start"], "speed": s["speed"],
				"position": s["position"], "facing": s["facing"], "events": s["events"]}
			if s.get("pull") is Dictionary:
				st[key]["pull"] = s["pull"]
			if s.get("motions") is Array and not (s["motions"] as Array).is_empty():
				st[key]["motions"] = s["motions"]
		var given = g.get("stage", {})
		for k in ["ground", "backdrop"]:
			if given is Dictionary and given.has(k):
				st[k] = given[k]
		out["stage"] = st
	# finishing passes (spec 93c, fx_finish.gd): only for a graph with `finish`; written in as layers and motions
	var finish := Finish.apply(out, info) if Finish.wanted(g) else []
	return {"graph": out, "warnings": warnings, "finish": finish}


static func _uses_events(g: Dictionary) -> bool:
	for l in g.get("layers", []):
		if l is Dictionary and l.has("start_at"):
			return true
	return false


## Effect time of `start` counted from `at` (5.3): "" plain seconds, "impact", a performer event or "target:<event>".
static func start_of(info: Dictionary, impact: float, at: String, start: float) -> float:
	if at == "":
		return start
	if at == "impact":
		return impact + start
	if at.begins_with("target:"):
		return event_time(info["target"], at.trim_prefix("target:")) + start
	return event_time(info["performer"], at) + start


## Effect time at which `event` of a slot happens (5.3).
static func event_time(slot: Dictionary, event: String) -> float:
	var ev: Dictionary = slot["events"]
	if not ev.has(event):
		return float(slot["start"])
	return float(slot["start"]) + float(ev[event]) / float(slot["speed"])


static func _v3(a) -> Vector3:
	if a is Vector3:
		return a
	if a is Array and a.size() >= 3:
		return Vector3(float(a[0]), float(a[1]), float(a[2]))
	return Vector3.ZERO


## Builds the characters. `legacy`: today's box figure (capture path), used only when the graph has no stage and no role.
func build(g: Dictionary, legacy: bool = false) -> void:
	for c in get_children():
		c.queue_free()
	_slots = []
	_legacy = []
	info = resolve(g)
	var real := default_backdrop(g) == "dark"  # the realistic pack: its smooth, lit figure
	if legacy and not g.has("stage") and not g.has("role"):
		info["legacy"] = true
		return
	for key in ["performer", "target"]:
		var s: Dictionary = info[key]
		var node := Node3D.new()
		node.name = key
		node.position = _v3(s["position"])
		node.rotation.y = deg_to_rad(float(s["facing"]))
		node.scale = Vector3.ONE * maxf(0.01, float(s.get("scale", 1.0)))
		add_child(node)
		var m
		if user_characters.has(str(s["shown"])):
			var u: Dictionary = user_characters[s["shown"]]
			m = Character.new()
			m.setup(u["scene"], u["mapping"], u["info"])
		else:
			m = Mannequin.new()
			m.build(s["shown"] if str(s["shown"]) != "none" else ("default:target" if key == "target" else "default:fighter"),
				real)
		node.add_child(m)
		if str(s["shown"]) == "none":
			# an empty slot keeps an invisible mannequin in its rest pose: its anchors still resolve (4.4)
			m.visible = false
			for part in m.find_children("*", "MeshInstance3D", true, false):
				part.remove_from_group("fx_character")
			s["ghost"] = true
		else:
			# the hit flash finds the struck character in this group: the target, or the performer if there is none
			if key == "target" or str(info["target"]["shown"]) == "none":
				for part in m.find_children("*", "MeshInstance3D", true, false):
					part.add_to_group("fx_target")
		_slots.append([s, node, m, Vector3.RIGHT])
	if _slots.size() == 2:
		for i in 2:
			var d: Vector3 = (_slots[i][1] as Node3D).position - (_slots[1 - i][1] as Node3D).position
			d.y = 0.0
			_slots[i][3] = d.normalized() if d.length() > 0.01 else (Vector3.RIGHT if i == 1 else Vector3.LEFT)
	for e in g.get("extras", []):  # extra targets of multi-target effects
		var s: Dictionary = (info["target"] as Dictionary).duplicate()
		s.erase("ghost")
		var pos := Vector3(float(e[0]), 0, float(e[1]))
		var node := Node3D.new()
		node.position = pos
		var d := _v3(info["performer"]["position"]) - pos
		node.rotation.y = atan2(-d.z, d.x)
		node.scale = Vector3.ONE * 0.85
		add_child(node)
		var m = Mannequin.new()
		m.build("default:target", real)
		node.add_child(m)
		for part in m.find_children("*", "MeshInstance3D", true, false):
			part.add_to_group("fx_target")
		if s.get("motions") is Array and not (s["motions"] as Array).is_empty():
			# an extra target moves like the target, from where it stands
			s["position"] = [pos.x, pos.y, pos.z]
			s["facing"] = rad_to_deg(node.rotation.y)
			s["scale"] = 0.85
		var aw := pos - _v3(info["performer"]["position"])
		aw.y = 0.0
		_slots.append([s, node, m, aw.normalized() if aw.length() > 0.01 else Vector3.RIGHT])


## Poses every character at effect time `t`. Before a slot's start it stands in idle, after its move it holds the last
## pose (a looping move keeps looping).
func pose(t: float) -> void:
	for entry in _slots:
		t = _pose_entry(entry, t)


## Poses only the slots in `which` (indices into the slots) at effect time `t`, exactly as pose(t) poses them; the
## others keep their pose. For sampling anchors many times a frame (fx_trail.gd): call pose() after to put the whole
## stage back.
func pose_slots(which: Array, t: float) -> void:
	for i in _slots.size():
		if i > which.max():
			return
		if which.has(i):
			t = _pose_entry(_slots[i], t)
		else:
			t = _slot_time(_slots[i], t)


## The effect time the next slot is posed at after this one (a moving slot's motions retime the clock for the slots
## after it, as pose() always did).
static func _slot_time(entry: Array, t: float) -> float:
	var s: Dictionary = entry[0]
	var moves = s.get("motions")
	var moving: bool = moves is Array and not (moves as Array).is_empty()
	if entry[2] == null or s.get("ghost", false) or not moving:
		return t
	return Motions.anim_time(moves, t)


## Poses one slot at effect time `t`; returns the time for the next slot (see _slot_time).
func _pose_entry(entry: Array, t: float) -> float:
	var s: Dictionary = entry[0]
	var m = entry[2]
	var moves = s.get("motions")
	var moving: bool = moves is Array and not (moves as Array).is_empty()
	if moving:
		(entry[1] as Node3D).transform = slot_at(s, t, entry[3])
	elif s.get("pull") is Dictionary:
		var xf := pull_at(s, t)
		(entry[1] as Node3D).position = xf.origin
		(entry[1] as Node3D).rotation = xf.basis.get_euler()
	if m == null:
		return t
	if s.get("ghost", false):
		m.pose_at("idle", 0.0)
		return t
	if moving:
		t = Motions.anim_time(moves, t)
	var a := (t - float(s["start"])) * float(s["speed"])
	var length := float(s.get("length", 0.0))
	if a < 0.0 and not bool(s.get("loop", false)) and bool(s.get("has_idle", false)):
		m.pose_at("idle", t)
	elif bool(s.get("loop", false)) and length > 0.0:
		m.pose_at(s["animation"], fposmod(a, length))
	else:
		m.pose_at(s["animation"], clampf(a, 0.0, length))
	return t


## The slot an anchor name is on: 1 for `target:` names, else 0.
static func slot_of(name: String) -> int:
	return 1 if name.begins_with("target:") else 0


## Where a slot stands at effect time `t` (docs/tendrils-water-pull.md): its `position` and `facing`, moved by its `pull`
## {"to": [x, y, z], "start": s, "end": s, "ease": p, "lift": m, "spin": deg, "tilt": deg}. Between `start` and `end`
## (effect seconds) the slot travels from `position` to `to` (a `to` below the floor sinks it), eased like the layers'
## ease (`ease` above 1 eases out, below 1 eases in: dragged faster and faster), on an arc `lift` m high, turning `spin`
## degrees about up and leaning `tilt` degrees towards where it is pulled. Anchors read the moved slot, so layers on the
## character follow it. Outside the window it stands at the start or the end.
static func pull_at(s: Dictionary, t: float) -> Transform3D:
	var from := _v3(s["position"])
	var yaw := deg_to_rad(float(s.get("facing", 0.0)))
	var p: Dictionary = s["pull"]
	var to := _v3(p.get("to", s["position"]))
	var t0 := float(p.get("start", 0.0))
	var t1 := maxf(float(p.get("end", t0 + 1.0)), t0 + 0.001)
	var x := clampf((t - t0) / (t1 - t0), 0.0, 1.0)
	var pe := float(p.get("ease", 0.5))
	var e := 1.0 - pow(1.0 - x, pe) if pe >= 1.0 else pow(x, 1.0 / maxf(pe, 0.01))
	var pos := from.lerp(to, e) + Vector3.UP * float(p.get("lift", 0.0)) * sin(PI * e)
	var b := Basis(Vector3.UP, yaw + deg_to_rad(float(p.get("spin", 0.0))) * e)
	var d := Vector3(to.x - from.x, 0.0, to.z - from.z)
	var tilt := deg_to_rad(float(p.get("tilt", 0.0))) * sin(PI * minf(e * 1.5, 1.0) * 0.5)
	if tilt != 0.0 and d.length() > 0.001:
		b = Basis(Vector3.UP.cross(d.normalized()).normalized(), tilt) * b
	return Transform3D(b, pos)


## Where a slot stands at effect time `t`, with its size, moved by its `pull` and then by its `motions`
## (fx_motions.gd). `away`: the direction on the floor from the other character to this one.
static func slot_at(s: Dictionary, t: float, away := Vector3.RIGHT) -> Transform3D:
	var xf := pull_at(s, t) if s.get("pull") is Dictionary else Transform3D(Basis(Vector3.UP, deg_to_rad(float(s.get("facing", 0.0)))), _v3(s["position"]))
	xf.basis = xf.basis * Basis.from_scale(Vector3.ONE * maxf(0.01, float(s.get("scale", 1.0))))
	var moves = s.get("motions")
	return Motions.apply(moves, xf, t, away) if moves is Array else xf


## An anchor's transform in effect space at effect time `t` (poses the stage at t).
func anchor_at(name: String, t: float) -> Transform3D:
	pose(t)
	return anchor(name)


## An anchor's transform in effect space at the last pose (`target:` prefix for the target).
func anchor(name: String) -> Transform3D:
	var slot := 0
	if name.begins_with("target:"):
		slot = 1
		name = name.trim_prefix("target:")
	if slot >= _slots.size():
		return Transform3D.IDENTITY
	var node: Node3D = _slots[slot][1]
	var m = _slots[slot][2]
	if m == null:
		return node.transform
	return transform * node.transform * m.anchor_local(name)


func is_legacy() -> bool:
	return bool(info.get("legacy", false))


## Schema for the app and the agent (effects/schema/stage.json).
static func schema() -> Dictionary:
	var moves := {}
	for k in Mannequin.MOVES:
		var m: Dictionary = Mannequin.MOVES[k]
		moves[k] = {"length": m["length"], "loop": m["loop"], "weapon": m["weapon"], "events": m["events"]}
	var roles := {}
	for r in ROLES:
		var d := resolve({"role": r, "impact": 0.0})
		roles[r] = {"why": d["why"]}
		for key in ["performer", "target"]:
			var s: Dictionary = d[key]
			roles[r][key] = {"character": s["character"], "animation": s["animation"], "position": s["position"],
				"facing": s["facing"], "sync": s.get("sync", "")}
	var anchors := []
	for a in ANCHOR_NAMES:
		anchors.append({"name": a, "info": ANCHOR_INFO[a]})
	return {"format": "fxstage", "graph_version": "0.2", "roles": roles, "role_by_tag": ROLE_BY_TAG,
		"anchors": anchors, "events": EVENTS, "backdrops": BACKDROPS, "grounds": GROUNDS,
		"characters": {"default:fighter": {"moves": moves, "height": Mannequin.H, "weapon": true},
			"default:target": {"moves": moves, "height": Mannequin.H, "weapon": false}},
		"preroll_max": PREROLL_MAX, "heavy_tags": HEAVY_TAGS, "spin_tags": SPIN_TAGS, "knockdown_tags": KNOCKDOWN_TAGS,
		"far": FAR, "motions": Motions.schema()}
