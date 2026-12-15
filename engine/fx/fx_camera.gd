extends RefCounted
## The effect's camera track (format 0.2 `camera`, docs/fxgraph-0.2.md 6.2; work package 33). Plays where the viewer
## picks "Effect camera" in the web player, and in captures that ask for it; the free camera stays the default.
##
##   "camera": {"keys": [{"t": 0, "start_at": "contact", "orbit": {"around": "root", "yaw": 30, "pitch": 12,
##     "distance": 6}, "target": "chest", "fov": 35, "ease": "inout"}, ...],
##     "shake": [{"t": 0, "start_at": "contact", "strength": 0.15, "decay": 6, "frequency": 18}]}
##
## A key places the camera at `position` (effect space) or on an `orbit` (degrees around `around`, an anchor or a point,
## at `distance` m; yaw 0 looks along -z like the game view), looks at `target` (a point or an anchor) with a vertical
## `fov` in degrees. Anchors are read at the key's time. Between two keys the camera blends with the later key's
## `ease` (linear, in, out, inout); `cut: true` jumps to that key. Two orbit keys around the same point blend along the
## orbit (yaw, pitch and distance), so the camera circles instead of cutting across. Before the first key the camera
## holds it, after the last key too. A shake moves the camera and its aim by up to `strength` m, falling off with
## `decay` per second, `frequency` wiggles per second; repeatable (no random numbers at play time).

const Stage := preload("res://fx/fx_stage.gd")
const EASES := ["linear", "in", "out", "inout"]


static func has_track(g: Dictionary) -> bool:
	var c = g.get("camera")
	return c is Dictionary and c.get("keys") is Array and not (c["keys"] as Array).is_empty()


## The track with every `start_at` turned into plain seconds: {keys: [...], shake: [...]}, each sorted by time.
static func resolve(g: Dictionary) -> Dictionary:
	var c: Dictionary = g.get("camera", {}) if g.get("camera") is Dictionary else {}
	var info := Stage.resolve(g)
	var impact := float(g.get("impact", 0.0))
	var out := {"keys": [], "shake": []}
	for list in ["keys", "shake"]:
		for k in c.get(list, []):
			if not k is Dictionary:
				continue
			var d: Dictionary = (k as Dictionary).duplicate(true)
			d["t"] = Stage.start_of(info, impact, str(d.get("start_at", "")), float(d.get("t", 0.0)))
			d.erase("start_at")
			(out[list] as Array).append(d)
		(out[list] as Array).sort_custom(func(a, b): return float(a["t"]) < float(b["t"]))
	return out


static func _point(v, stage, t: float, fallback: Vector3) -> Vector3:
	if v is Array and v.size() >= 3:
		return Vector3(float(v[0]), float(v[1]), float(v[2]))
	if v is String and v != "" and stage != null and not stage.is_legacy():
		return stage.anchor_at(v, t).origin
	return fallback


## One key's camera: {orbit: bool, around, yaw, pitch, distance, position, target, fov}.
static func _key(k: Dictionary, stage) -> Dictionary:
	var t := float(k["t"])
	var target := _point(k.get("target", [0, 0.9, 0]), stage, t, Vector3(0, 0.9, 0))
	var d := {"target": target, "fov": float(k.get("fov", 38.0)), "orbit": false}
	if k.get("orbit") is Dictionary:
		var o: Dictionary = k["orbit"]
		d["orbit"] = true
		d["around"] = _point(o.get("around", "root"), stage, t, Vector3.ZERO)
		d["yaw"] = float(o.get("yaw", 0.0))
		d["pitch"] = float(o.get("pitch", 15.0))
		d["distance"] = float(o.get("distance", 6.0))
		d["position"] = _orbit_pos(d["around"], d["yaw"], d["pitch"], d["distance"])
	else:
		d["position"] = _point(k.get("position", [0, 4.3, 5.3]), stage, t, Vector3(0, 4.3, 5.3))
	return d


static func _orbit_pos(around: Vector3, yaw: float, pitch: float, dist: float) -> Vector3:
	var y := deg_to_rad(yaw)
	var p := deg_to_rad(pitch)
	return around + Vector3(sin(y) * cos(p), sin(p), cos(y) * cos(p)) * dist


static func _ease(k: float, mode: String) -> float:
	k = clampf(k, 0.0, 1.0)
	match mode:
		"in":
			return k * k
		"out":
			return 1.0 - (1.0 - k) * (1.0 - k)
		"inout":
			return k * k * (3.0 - 2.0 * k)
	return k


## The camera at effect time `t` of a resolved track: {position, target, fov} in effect space. Poses the stage when
## keys name anchors: pose it back at the effect's time afterwards.
static func sample(track: Dictionary, t: float, stage = null) -> Dictionary:
	var keys: Array = track.get("keys", [])
	if keys.is_empty():
		return {}
	var i := 0
	while i < keys.size() - 1 and float(keys[i + 1]["t"]) <= t:
		i += 1
	var a := _key(keys[i], stage)
	var out := a
	if i < keys.size() - 1 and t > float(keys[i]["t"]):
		var nk: Dictionary = keys[i + 1]
		if not bool(nk.get("cut", false)):
			var b := _key(nk, stage)
			var span := maxf(float(nk["t"]) - float(keys[i]["t"]), 0.0001)
			var k := _ease((t - float(keys[i]["t"])) / span, str(nk.get("ease", "inout")))
			out = {"target": (a["target"] as Vector3).lerp(b["target"], k), "fov": lerpf(a["fov"], b["fov"], k)}
			if a["orbit"] and b["orbit"] and (a["around"] as Vector3).distance_to(b["around"]) < 0.5:
				var dy := wrapf(float(b["yaw"]) - float(a["yaw"]), -180.0, 180.0)
				out["position"] = _orbit_pos((a["around"] as Vector3).lerp(b["around"], k), float(a["yaw"]) + dy * k,
					lerpf(a["pitch"], b["pitch"], k), lerpf(a["distance"], b["distance"], k))
			else:
				out["position"] = (a["position"] as Vector3).lerp(b["position"], k)
	var off := shake_at(track, t)
	return {"position": (out["position"] as Vector3) + off, "target": (out["target"] as Vector3) + off * 0.5,
		"fov": clampf(float(out["fov"]), 5.0, 120.0)}


## The summed shake offset at effect time `t`.
static func shake_at(track: Dictionary, t: float) -> Vector3:
	var off := Vector3.ZERO
	for s in track.get("shake", []):
		var lt := t - float(s["t"])
		if lt < 0.0:
			continue
		var amp := float(s.get("strength", 0.1)) * exp(-float(s.get("decay", 6.0)) * lt)
		if amp < 0.0005:
			continue
		var w := TAU * float(s.get("frequency", 18.0)) * lt
		off += Vector3(sin(w), sin(w * 1.31 + 1.7), sin(w * 0.87 + 4.1)) * amp
	return off
