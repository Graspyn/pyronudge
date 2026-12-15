extends RefCounted
## Motion analysis of one move of a character (docs/archive/specs/50-character-first.md, part 2): the move is sampled at 120 Hz on
## the stage and measured. The result says when things happen (events with a confidence), how the move splits into
## phases, what shape the swing has (arc plane, angle, direction, reach, fast window, ground contacts) and where every
## anchor is (tracks at 30 Hz). Effects are placed from these numbers, so they sit on the real motion.
##
## Space: effect axes with the character at the origin at time 0, looking along +X (up +Y, its right +Z). A target
## mannequin stands at TARGET_DISTANCE in front of it (the default strike distance) for the closest approach.
## Deterministic: the same character and move always give the same JSON (values are rounded).
##
## Event rules (all on the 120 Hz samples, speeds from central differences):
## - The swing is the weapon tip for strikes and blocks, the faster hand (while ahead of the chest) for casts and
##   shots, the chest for hits. Its peak is the end of the run of samples at 80 % of the highest speed or more.
## - The swing stops when, within 0.15 s after the peak, its speed falls under 20 % of the peak and then either
##   reverses or stays under half the peak for 0.1 s.
## - `contact` (strike): the closest approach of the tip to the target's chest during the swing, when it passes
##   within REACH; with the target out of reach, the stop (else the closest approach, low confidence). `contact`
##   (block): the stop. `release` (cast, shot): the stop of the hand, else its peak. `contact` (hit): the first sample
##   where the chest starts to move.
## - `windup`: strikes, the last speed minimum before the peak (the tip starts towards the target side); casts and
##   shots, where the hand first passes 10 % of its peak. `recover`: the last speed minimum (under 15 % of the peak)
##   after contact or release that is followed by the move going back to rest, else where all motion has settled.
## - `step_l`, `step_r`: a foot that moved slows below 0.3 m/s near its lowest height (first plant; every plant is in
##   shape.ground_contacts). `land`: the first plant after both feet were off the ground, or the hips settling low
##   after a fall. `turn`: the highest hips yaw rate when it passes 180 degrees per second.
## Events from the file (glTF extras) win over the measurement and are marked `source: file`.

const VERSION := 1
const RATE := 120
const OUT_RATE := 30
## the arc's polyline is finer than the tracks: a fast swing moves 20 cm and more between 30 Hz samples
const ARC_RATE := 60
const TARGET_DISTANCE := 1.1
## the target is within reach when the weapon tip passes its chest this close (metres of the humanoid)
const REACH := 0.75
const ANCHORS := ["root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r"]
## The default humanoid of every project (fx_mannequin.gd) plays on the stage as the fighter.
const HUMANOID := "default:humanoid"

const Stage := preload("res://fx/fx_stage.gd")
const Mannequin := preload("res://fx/fx_mannequin.gd")

const ROLE_WORDS := [
	["hit", ["hit", "hurt", "damage", "knock", "death", "die", "stagger", "flinch"]],
	["block", ["block", "guard", "parry", "shield"]],
	["cast", ["cast", "spell", "magic", "summon", "channel"]],
	["shot", ["shoot", "shot", "throw", "fire", "bow", "toss"]],
	["strike", ["strike", "attack", "swing", "slash", "punch", "kick", "smash", "stab", "chop", "combo", "slam", "jab"]],
	["locomotion", ["walk", "run", "jog", "sprint", "jump", "dash", "roll", "move", "step"]],
	["idle", ["idle", "stand", "breath", "wait", "survey", "pose"]],
]


## What a move is for, from its name (English words): strike, block, cast, shot, hit, locomotion, idle or "" (unknown,
## then the motion decides).
static func role_from_name(move: String) -> String:
	var n := move.to_lower()
	for pair in ROLE_WORDS:
		for w in pair[1]:
			if n.contains(w):
				return pair[0]
	return ""


## Analyses `move` of `character` ("default:humanoid" or a user character "asset:<id>" that was added with
## Stage.add_user_character). `parent` is any node in the scene tree (characters are posed inside it).
## `file_events`: event -> seconds from the file; they win over the measurement.
static func analyse(parent: Node, character: String, move: String, file_events: Dictionary = {}) -> Dictionary:
	var shown := "default:fighter" if character == HUMANOID else character
	var moves := Stage.moves_of(shown)
	if not moves.has(move):
		return {"error": "unknown move '%s'" % move}
	var info: Dictionary = moves[move]
	var length := float(info["length"])
	var loop := bool(info["loop"])
	# thresholds and the target distance scale with the character's height (1.7 m for the humanoid)
	var unit := 1.0
	if Stage.user_characters.has(shown):
		unit = maxf(0.01, float(Stage.user_characters[shown]["info"].get("height", 1.7)) / 1.7)
	var st = Stage.new()
	parent.add_child(st)
	st.build({"role": "strike", "impact": 0.0, "layers": [], "stage": {
		"performer": {"character": shown, "animation": move, "start": 0.0, "position": [0, 0, 0], "facing": 0.0},
		"target": {"character": "default:target", "animation": "idle", "start": 0.0, "position": [TARGET_DISTANCE * unit, 0, 0],
			"facing": 180.0, "scale": unit}}})
	var n := maxi(1, int(floor(length * RATE + 0.0001)) + 1)
	var pos := {}
	for a in ANCHORS:
		pos[a] = []
	var target_chest := []
	var yaw := []
	for i in n:
		var t := minf(float(i) / RATE, length)
		st.pose(t)
		for a in ANCHORS:
			pos[a].append(st.anchor(a).origin)
		target_chest.append(st.anchor("target:chest").origin)
		var hb: Basis = st.anchor("hips").basis
		yaw.append(atan2(-hb.x.z, hb.x.x))
	parent.remove_child(st)
	st.free()
	var m := _Measure.new(pos, target_chest, yaw, n, length, loop, unit)
	var role := role_from_name(move)
	if role == "":
		role = m.guess_role()
	var ev := m.events(role)
	var events := {}
	for e in ev:
		events[e] = {"t": _r(ev[e][0], 4), "confidence": _r(ev[e][1], 2), "source": "measured"}
	for e in file_events:
		events[str(e)] = {"t": _r(float(file_events[e]), 4), "confidence": 1.0, "source": "file"}
	var times := {}
	for e in events:
		times[e] = float(events[e]["t"])
	return {"version": VERSION, "move": move, "length": _r(length, 4), "loop": loop, "role": role, "events": events,
		"phases": phases_of(role, times, length), "shape": m.shape(role, times), "tracks": m.tracks()}


## Phases from the events (format 0.2, section 6.3): strikes and blocks anticipation, strike, follow_through,
## recovery; casts and shots gather, release, recovery; hits impact, recovery. Empty ones are left out.
static func phases_of(role: String, ev: Dictionary, length: float) -> Array:
	var cuts := []
	if role in ["strike", "block"] and ev.has("contact"):
		cuts = [["anticipation", 0.0], ["strike", ev.get("windup", 0.0)], ["follow_through", ev["contact"]],
			["recovery", ev.get("recover", length)]]
	elif role in ["cast", "shot"] and ev.has("release"):
		cuts = [["gather", 0.0], ["release", ev["release"]], ["recovery", ev.get("recover", length)]]
	elif role == "hit" and ev.has("contact"):
		cuts = [["impact", ev["contact"]], ["recovery", ev.get("recover", length)]]
	var out := []
	for i in cuts.size():
		var a := clampf(float(cuts[i][1]), 0.0, length)
		var b := length if i == cuts.size() - 1 else clampf(float(cuts[i + 1][1]), 0.0, length)
		if b - a > 0.0001:
			out.append({"name": cuts[i][0], "start": _r(a, 4), "end": _r(b, 4)})
	return out


static func _r(v: float, d: int) -> float:
	return _Measure._r(v, d)


## The measurements on the sampled positions.
class _Measure:
	var pos: Dictionary
	var tc: Array
	var yaw: Array
	var n: int
	var length: float
	var loop: bool
	## metres of the humanoid in this character's units
	var unit: float
	var _speed := {}

	static func _r(v: float, d: int) -> float:
		var f := pow(10.0, d)
		var x := roundf(v * f) / f
		return 0.0 if x == 0.0 else x  # no -0

	static func _rv(v: Vector3, d: int) -> Array:
		return [_r(v.x, d), _r(v.y, d), _r(v.z, d)]

	func _init(p: Dictionary, target_chest: Array, y: Array, count: int, len_s: float, lp: bool, u: float) -> void:
		unit = u
		pos = p
		tc = target_chest
		yaw = y
		n = count
		length = len_s
		loop = lp

	func t_of(i: int) -> float:
		return minf(float(i) / RATE, length)

	func vel(a: String, i: int) -> Vector3:
		var p: Array = pos[a]
		if n < 2:
			return Vector3.ZERO
		var i0 := maxi(0, i - 1)
		var i1 := mini(n - 1, i + 1)
		var dt := t_of(i1) - t_of(i0)
		return Vector3.ZERO if dt <= 0.0 else (p[i1] - p[i0]) / dt

	func speed(a: String) -> PackedFloat32Array:
		if not _speed.has(a):
			var s := PackedFloat32Array()
			s.resize(n)
			for i in n:
				s[i] = vel(a, i).length()
			_speed[a] = s
		return _speed[a]

	static func argmax(s: PackedFloat32Array, from: int = 0, to: int = -1) -> int:
		var best := from
		var end := s.size() if to < 0 else mini(to, s.size())
		for i in range(from, end):
			if s[i] > s[best]:
				best = i
		return best

	## The hand that does the cast or shot: the faster one while it is ahead of the chest. Returns [anchor, speeds].
	func casting_hand() -> Array:
		var best := ["hand_r", PackedFloat32Array()]
		var top := -1.0
		for h in ["hand_r", "hand_l"]:
			var s := speed(h).duplicate()
			for i in n:
				if (pos[h][i] as Vector3).x - (pos["chest"][i] as Vector3).x <= 0.05 or vel(h, i).x <= 0.0:
					s[i] = 0.0
			var p := s[argmax(s)]
			if p > top + 0.0001:
				top = p
				best = [h, s]
		return best

	func guess_role() -> String:
		var tip := speed("weapon_tip")
		var hips := speed("hips")
		var top := tip[argmax(tip)]
		if loop or hips[argmax(hips)] > 1.2 * unit:
			return "locomotion"
		if top > 4.0 * unit:
			return "strike"
		return "idle" if top < 1.0 * unit else ""

	## The swing of a speed curve: runs of samples at 80 % of the highest speed or more, and the first of them that ends
	## in a stop. {start, peak (end of the run), max (fastest sample of the run), top, stop (index or -1)}.
	func swing(s: PackedFloat32Array) -> Dictionary:
		var ip := argmax(s)
		var top := s[ip]
		if top <= 0.0001:
			return {"start": 0, "peak": ip, "top": 0.0, "stop": -1, "max": ip}
		var fallback := {}
		var i := 0
		while i < n:
			if s[i] < 0.8 * top:
				i += 1
				continue
			var a := i
			var e := i
			while e + 1 < n and s[e + 1] >= 0.8 * top:
				e += 1
			var run := {"start": a, "peak": e, "top": top, "stop": -1, "max": argmax(s, a, e + 1)}
			var k := e + 1
			while k < n and k <= e + int(0.15 * RATE):
				if s[k] < 0.2 * top:
					if _stays_stopped(s, k, top) or _reverses(s, e, k):
						run["stop"] = k
					break
				k += 1
			if run["stop"] >= 0:
				return run
			if ip >= a and ip <= e:
				fallback = run
			i = e + 1
		return fallback

	func _stays_stopped(s: PackedFloat32Array, stop: int, top: float) -> bool:
		for k in range(stop, mini(n, stop + int(0.1 * RATE) + 1)):
			if s[k] >= 0.5 * top:
				return false
		return true

	## Whether the motion turns back at the stop: the velocity before and after point in opposite directions.
	var _swing_anchor := "weapon_tip"

	func _reverses(_s: PackedFloat32Array, peak: int, stop: int) -> bool:
		var before := vel(_swing_anchor, peak)
		var after := vel(_swing_anchor, mini(n - 1, stop + 2))
		return after.length() > 0.0001 and before.dot(after) < 0.0

	## Last local minimum of `s` before index `before` (the start of the acceleration into the peak).
	func last_min_before(s: PackedFloat32Array, before: int) -> int:
		var i := before
		while i > 0 and s[i - 1] <= s[i]:
			i -= 1
		return i

	## After `from`: the last local minimum under `under` that is followed by clearly faster motion (the way back to
	## rest), else the first sample from which everything stays under 2 % of `top`.
	func recover_after(s: PackedFloat32Array, from: int, under: float, top: float) -> int:
		var last := -1
		for i in range(maxi(1, from + 1), n - int(0.05 * RATE)):
			if s[i] < under and s[i] <= s[i - 1] and s[i] <= s[i + 1]:
				for k in range(i + 1, n):
					if s[k] >= maxf(3.0 * s[i], 0.1 * top):
						last = i
						break
		if last >= 0:
			return last
		var settled := n - 1
		while settled > from + 1 and s[settled - 1] < 0.02 * top:
			settled -= 1
		return settled

	func events(role: String) -> Dictionary:
		var ev := {}
		if n < 3:
			return ev
		match role:
			"strike", "block":
				_swing_anchor = "weapon_tip"
				var s := speed("weapon_tip")
				var w := swing(s)
				if w.is_empty() or w["top"] < 0.5 * unit:
					return _ground_events(ev)
				var wind := last_min_before(s, int(w["start"]))
				ev["windup"] = [t_of(wind), 0.7 if wind > 0 else 0.4]
				# strikes: where the swing passes closest to the target when it reaches it; blocks, or a target out of
				# reach: where the swing stops (a swing with follow-through stops well after it passed the body)
				var end: int = w["stop"] + int(0.05 * RATE) if w["stop"] >= 0 else mini(n, int(w["peak"]) + int(0.25 * RATE))
				var close := _closest_approach(wind, mini(n, end + 1))
				var gap: float = (pos["weapon_tip"][close] as Vector3).distance_to(tc[close])
				if role == "strike" and gap <= REACH * unit:
					var agree: bool = w["stop"] >= 0 and absf(t_of(w["stop"]) - t_of(close)) < 0.05
					ev["contact"] = [t_of(close), 0.9 if agree else 0.8]
				elif w["stop"] >= 0:
					ev["contact"] = [t_of(w["stop"]), 0.75 if role == "block" else 0.5]
				else:
					ev["contact"] = [t_of(close), 0.4]
				var c := int(round(float(ev["contact"][0]) * RATE))
				ev["recover"] = [t_of(recover_after(s, c + int(0.05 * RATE), 0.15 * float(w["top"]), w["top"])), 0.6]
			"cast", "shot":
				var h: Array = casting_hand()
				_swing_anchor = h[0]
				var s: PackedFloat32Array = h[1]
				var w := swing(s)
				if w.is_empty() or w["top"] < 0.3 * unit:
					return _ground_events(ev)
				var first := 0
				while first < n - 1 and s[first] < 0.1 * float(w["top"]):
					first += 1
				ev["windup"] = [t_of(first), 0.6]
				var rel: int = w["stop"] if w["stop"] >= 0 else w["max"]
				ev["release"] = [t_of(rel), 0.85 if w["stop"] >= 0 else 0.6]
				var full := speed(h[0])
				ev["recover"] = [t_of(recover_after(full, rel + int(0.05 * RATE), 0.15 * float(w["top"]), w["top"])), 0.6]
			"hit":
				var s := speed("chest")
				var w := swing(s)
				if w.is_empty() or w["top"] < 0.1 * unit:
					return _ground_events(ev)
				var first := 0
				while first < n - 1 and s[first + 1] < 0.1 * float(w["top"]):
					first += 1
				ev["contact"] = [t_of(first), 0.8 if first == 0 else 0.6]
				ev["recover"] = [t_of(recover_after(s, int(w["max"]), 0.15 * float(w["top"]), w["top"])), 0.6]
		return _ground_events(ev)

	func _closest_approach(from: int, to: int) -> int:
		var best := from
		var bd := INF
		for i in range(from, mini(to, n)):
			var d := (pos["weapon_tip"][i] as Vector3).distance_to(tc[i])
			if d < bd - 0.00001:
				bd = d
				best = i
		return best

	## Foot plants, landing and turn (all roles).
	func _ground_events(ev: Dictionary) -> Dictionary:
		var plants := ground_contacts()
		for p in plants:
			var key := "step_l" if p["foot"] == "foot_l" else "step_r"
			if not ev.has(key):
				ev[key] = [p["t"], 0.7]
		# land: the first plant after both feet were off the ground
		var low := {}
		for f in ["foot_l", "foot_r"]:
			low[f] = _lowest(f)
		var airborne := -1
		for i in n:
			var up_l: float = (pos["foot_l"][i] as Vector3).y - low["foot_l"]
			var up_r: float = (pos["foot_r"][i] as Vector3).y - low["foot_r"]
			if up_l > 0.15 * unit and up_r > 0.15 * unit:
				airborne = i
				break
		if airborne >= 0:
			for p in plants:
				if p["i"] > airborne:
					ev["land"] = [p["t"], 0.7]
					break
			if not ev.has("land"):  # a fall: the hips come down low and settle
				var hs := speed("hips")
				var stand: float = (pos["hips"][0] as Vector3).y
				for i in range(airborne, n):
					if (pos["hips"][i] as Vector3).y < 0.45 * stand and hs[i] < 0.3 * unit:
						ev["land"] = [t_of(i), 0.5]
						break
		# turn: the highest hips yaw rate
		var best := 0.0
		var at := -1
		for i in range(1, n - 1):
			var d := wrapf(float(yaw[i + 1]) - float(yaw[i - 1]), -PI, PI) / (t_of(i + 1) - t_of(i - 1))
			if absf(d) > best:
				best = absf(d)
				at = i
		if at >= 0 and rad_to_deg(best) > 180.0:
			ev["turn"] = [t_of(at), clampf(rad_to_deg(best) / 720.0, 0.3, 0.9)]
		return ev

	func _lowest(f: String) -> float:
		var low := INF
		for p in pos[f]:
			low = minf(low, (p as Vector3).y)
		return low

	## Every plant of a foot: a moving foot that slows below 0.3 m/s within 5 cm of its lowest height, or a foot that was
	## lifted 8 cm and comes back within 3 cm of its lowest height (cycles that walk on the spot). Plants of one foot
	## less than 0.1 s apart count once.
	func ground_contacts() -> Array:
		var out := []
		for f in ["foot_l", "foot_r"]:
			var s := speed(f)
			var low := _lowest(f)
			var was_moving := false
			var lifted := false
			var last := -1000
			for i in n:
				var h: float = (pos[f][i] as Vector3).y - low
				if s[i] > 0.6 * unit:
					was_moving = true
				if h > 0.08 * unit:
					lifted = true
				var plant := (was_moving and s[i] < 0.3 * unit and h < 0.05 * unit) or (lifted and h < 0.03 * unit)
				if plant:
					if i - last > int(0.1 * RATE):
						out.append({"foot": f, "i": i, "t": t_of(i), "position": pos[f][i]})
					last = i
					was_moving = false
					lifted = false
		out.sort_custom(func(x, y): return x["i"] < y["i"] or (x["i"] == y["i"] and x["foot"] < y["foot"]))
		return out

	func shape(role: String, ev: Dictionary) -> Dictionary:
		var tip := speed("weapon_tip")
		var hips0: Array = pos["hips"]
		var reach := 0.0
		for i in n:
			reach = maxf(reach, (pos["weapon_tip"][i] as Vector3).distance_to(hips0[i]))
		var out := {"reach": _r(reach, 3)}
		var contacts := []
		for p in ground_contacts():
			contacts.append({"foot": p["foot"], "t": _r(p["t"], 4), "position": _rv(p["position"], 3)})
		out["ground_contacts"] = contacts
		var anchor := "weapon_tip"
		if role in ["cast", "shot"]:
			anchor = casting_hand()[0]
		var s := speed(anchor)
		var ip := argmax(s)
		var top := s[ip]
		out["swing_anchor"] = anchor
		out["peak_speed"] = _r(top, 3)
		out["peak_t"] = _r(t_of(ip), 4)
		if top <= 0.0001:
			out["fast_window"] = null
			out["arc"] = null
			return out
		# fast window: around the peak, where the speed is at least half the peak
		var a := ip
		var b := ip
		while a > 0 and s[a - 1] >= 0.5 * top:
			a -= 1
		while b < n - 1 and s[b + 1] >= 0.5 * top:
			b += 1
		out["fast_window"] = [_r(t_of(a), 4), _r(t_of(b), 4)]
		if not role in ["strike", "block"]:
			out["arc"] = null
			return out
		out["arc"] = _arc(ev, a, b)
		return out

	## The tip's swept arc from windup to recover: points [t, x, y, z] at 60 Hz, the plane of the swing (windup to
	## contact) as a normal (right-hand rule along the motion), the angle swept around the chest in that plane, and the
	## direction of the tip at its fastest.
	func _arc(ev: Dictionary, fast_a: int, fast_b: int) -> Dictionary:
		var i0 := int(round(float(ev.get("windup", 0.0)) * RATE))
		var i1 := mini(n - 1, int(round(float(ev.get("recover", length)) * RATE)))
		var ic := mini(n - 1, int(round(float(ev.get("contact", t_of(fast_b))) * RATE)))
		if ic <= i0:
			ic = mini(n - 1, maxi(fast_b, i0 + 1))
		var step := RATE / ARC_RATE
		var points := []
		var i := i0
		while i <= i1:
			points.append([_r(t_of(i), 4)] + _rv(pos["weapon_tip"][i], 4))
			i += step
		if (i - step) != i1:
			points.append([_r(t_of(i1), 4)] + _rv(pos["weapon_tip"][i1], 4))
		var pts := []
		for k in range(i0, ic + 1):
			pts.append(pos["weapon_tip"][k])
		var normal := _plane_normal(pts)
		var turn := 0.0
		for k in range(i0, ic + 1):
			turn += normal.dot(_cross_step(k, ic))
		if turn < 0.0:
			normal = -normal
		var angle := 0.0
		var prev := Vector3.ZERO
		for k in range(i0, ic + 1):
			var r: Vector3 = pos["weapon_tip"][k] - pos["chest"][k]
			r -= normal * r.dot(normal)
			if k > i0 and r.length() > 0.001 and prev.length() > 0.001:
				angle += prev.signed_angle_to(r, normal)
			prev = r
		var c := Vector3.ZERO
		for p in pts:
			c += p
		c /= maxf(1.0, float(pts.size()))
		var mid := (fast_a + fast_b) / 2
		return {"points": points, "normal": _rv(normal, 4), "center": _rv(c, 3), "angle_deg": _r(absf(rad_to_deg(angle)), 1),
			"direction": _direction(normal, vel("weapon_tip", mid), absf(rad_to_deg(angle)))}

	func _cross_step(k: int, last: int) -> Vector3:
		if k >= last:
			return Vector3.ZERO
		var r: Vector3 = pos["weapon_tip"][k] - pos["chest"][k]
		var d: Vector3 = pos["weapon_tip"][k + 1] - pos["weapon_tip"][k]
		return r.cross(d)

	## A short straight swing along the facing is a thrust; a swing in a flat plane goes left to right or right to left
	## (seen from the character); a swing in an upright plane is overhead (down at its fastest) or upward.
	static func _direction(normal: Vector3, v: Vector3, angle_deg: float) -> String:
		if angle_deg < 45.0 and absf(v.x) >= maxf(absf(v.y), absf(v.z)):
			return "thrust" if v.x > 0.0 else "pull"
		if absf(normal.y) >= 0.7:
			return "left_to_right" if normal.y < 0.0 else "right_to_left"
		return "overhead" if v.y < 0.0 else "upward"

	## Normal of the best plane through the points (smallest axis of their spread), by Jacobi rotations.
	static func _plane_normal(pts: Array) -> Vector3:
		if pts.size() < 3:
			return Vector3.UP
		var c := Vector3.ZERO
		for p in pts:
			c += p
		c /= float(pts.size())
		var m := [[0.0, 0.0, 0.0], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]]
		for p in pts:
			var d: Vector3 = p - c
			for r in 3:
				for k in 3:
					m[r][k] += d[r] * d[k]
		var v := [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
		for _sweep in 30:
			for pq in [[0, 1], [0, 2], [1, 2]]:
				var p: int = pq[0]
				var q: int = pq[1]
				if absf(m[p][q]) < 1e-12:
					continue
				var th := 0.5 * atan2(2.0 * m[p][q], m[q][q] - m[p][p])
				var cs := cos(th)
				var sn := sin(th)
				for k in 3:
					var mkp: float = m[k][p]
					var mkq: float = m[k][q]
					m[k][p] = cs * mkp - sn * mkq
					m[k][q] = sn * mkp + cs * mkq
				for k in 3:
					var mpk: float = m[p][k]
					var mqk: float = m[q][k]
					m[p][k] = cs * mpk - sn * mqk
					m[q][k] = sn * mpk + cs * mqk
				for k in 3:
					var vkp: float = v[k][p]
					var vkq: float = v[k][q]
					v[k][p] = cs * vkp - sn * vkq
					v[k][q] = sn * vkp + cs * vkq
		var low := 0
		for k in [1, 2]:
			if m[k][k] < m[low][low]:
				low = k
		var nrm := Vector3(v[0][low], v[1][low], v[2][low]).normalized()
		return Vector3.UP if nrm.length() < 0.5 else nrm

	## Every anchor at 30 Hz: position, velocity (from the 120 Hz samples) and speed.
	func tracks() -> Dictionary:
		var out := {}
		var step := RATE / OUT_RATE
		for a in ANCHORS:
			var p := []
			var v := []
			var s := []
			var i := 0
			while i < n:
				var vv := vel(a, i)
				p.append(_rv(pos[a][i], 4))
				v.append(_rv(vv, 3))
				s.append(_r(vv.length(), 3))
				i += step
			out[a] = {"p": p, "v": v, "s": s}
		return {"rate": OUT_RATE, "anchors": out}
