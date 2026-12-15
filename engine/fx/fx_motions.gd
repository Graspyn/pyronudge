extends RefCounted
## Stage motions (docs/any-shape-any-motion.md, step 2): what an effect does to a character's body. A stage slot's
## `motions` is a list of {"type": ..., "start": s, "end": s, ...} run in order on top of where the slot stands (its
## `position`, `facing` and `pull`). Times are effect seconds. Each motion eases from nothing at `start` to all of it at
## `end` (`ease` above 1 eases out, below 1 eases in, like the layers' ease) and stays there, or goes back over `back`
## seconds after `end`. Anchors read the moved slot, so every layer on the character follows it.

const Curves := preload("res://fx/fx_curves.gd")

## Every type with its own fields: [default, doc]. All types also take start, end, ease and back (COMMON).
const COMMON := {
	"start": [0.0, "effect seconds at which it begins"],
	"end": [1.0, "effect seconds at which it is complete"],
	"ease": [1.0, "above 1 eases out (fast, then slow), below 1 eases in (slow, then fast)"],
	"back": [0.0, "seconds over which it goes back after end (0 = it stays)"],
}
const TYPES := {
	"knockback": {"doc": "thrown away from the other character (or `from`), on an arc, tumbling",
		"distance": [2.0, "metres thrown"], "height": [0.5, "height of the arc (m)"],
		"from": ["other", "where the blow comes from: other (the other character) or a point [x, y, z]"],
		"tumble": [0.0, "degrees it tips over backwards on the way"], "ease_default": 2.0},
	"lift": {"doc": "levitates: rises, then hovers with a slow bob",
		"height": [1.2, "metres it rises"], "bob": [0.06, "metres of hover bob"], "bob_speed": [0.8, "bobs per second"],
		"tilt": [0.0, "degrees it leans back as it rises (limp, held up)"], "ease_default": 2.0},
	"spin": {"doc": "turns about an axis through the hips",
		"deg": [360.0, "degrees turned"], "axis": ["up", "up, forward (a cartwheel) or side (a flip)"],
		"pivot": [0.9, "height of the axis above the feet (m)"]},
	"slam": {"doc": "yanked up into the air and slammed down into the floor",
		"height": [1.5, "metres up at the top"], "top": [0.55, "share of the time going up"],
		"tumble": [0.0, "degrees it tips over on the way down"]},
	"freeze": {"doc": "the animation stops (or slows): frozen in ice, held by a spell, a hit pause",
		"rate": [0.0, "speed of the animation meanwhile: 0 stopped, 0.2 slow motion"]},
	"scale": {"doc": "shrinks, grows or stretches about the feet",
		"to": [0.3, "the size at the end: a number, or [x, y, z] to stretch"]},
	"sink": {"doc": "sinks into the floor (quicksand, a portal, a grave)",
		"depth": [1.9, "metres it goes down"], "wobble": [6.0, "degrees it sways as it sinks"]},
	"drag": {"doc": "dragged along a curve (a curve spec: helix, path, points, orbit ...), turning to face along it",
		"curve": [{}, "a curve (fx_curves.gd); its points are in effect space (m), or from where the slot stands with relative"],
		"relative": [true, "the curve starts where the slot stands"],
		"face": [true, "turn to face along the curve"]},
	"squash": {"doc": "a toon hit reaction: squashed flat at `start`, then springs back past its size and wobbles to rest by `end`, keeping its volume",
		"amount": [0.22, "share it is squashed by at the hit (0.2 = 20 % lower, wider)"],
		"wobbles": [2.0, "spring swings before it rests"]},
	"shake": {"doc": "trembles in place (struck, shocked, frozen solid, rattled)",
		"amount": [0.04, "metres"], "freq": [14.0, "shakes per second"]},
}


static func types() -> Array:
	return TYPES.keys()


static func _f(m: Dictionary, name: String) -> float:
	var def = TYPES.get(str(m.get("type", "")), {}).get(name, COMMON.get(name, [0.0]))[0]
	var v = m.get(name, def)
	return float(v) if (v is float or v is int) else float(def)


## How far along a motion is at effect time `t`: 0 before `start`, eased to 1 at `end`, back to 0 over `back`.
static func amount(m: Dictionary, t: float) -> float:
	var t0 := _f(m, "start")
	var t1 := maxf(_f(m, "end"), t0 + 0.001)
	var p := float(m.get("ease", TYPES.get(str(m.get("type", "")), {}).get("ease_default", 1.0)))
	var e := _ease(clampf((t - t0) / (t1 - t0), 0.0, 1.0), p)
	var bk := _f(m, "back")
	if bk > 0.0 and t > t1:
		e *= 1.0 - smoothstep(0.0, 1.0, clampf((t - t1) / bk, 0.0, 1.0))
	return e


static func _ease(x: float, p: float) -> float:
	if p >= 1.0:
		return 1.0 - pow(1.0 - x, p)
	return pow(x, 1.0 / maxf(p, 0.01))


## The animation's own time at effect time `t`: freeze motions stop it (or slow it to `rate`) between start and end.
static func anim_time(list: Array, t: float) -> float:
	var out := t
	for m in list:
		if not m is Dictionary or str(m.get("type", "")) != "freeze":
			continue
		var t0 := _f(m, "start")
		var t1 := maxf(_f(m, "end"), t0)
		var held := clampf(t, t0, t1) - t0
		out -= held * (1.0 - clampf(_f(m, "rate"), 0.0, 1.0))
	return out


## Rotation about a point in effect space.
static func _about(xf: Transform3D, pivot: Vector3, b: Basis) -> Transform3D:
	return Transform3D(b, pivot) * Transform3D(Basis.IDENTITY, -pivot) * xf


## `xf` (where the slot stands, its scale in the basis) moved by every motion in `list` at effect time `t`. `away`: the
## direction on the floor from the other character to this one, for knockback.
static func apply(list: Array, xf: Transform3D, t: float, away: Vector3) -> Transform3D:
	var base := xf.origin
	var fwd := xf.basis.x.normalized()  # a character looks along its +X
	for m in list:
		if not m is Dictionary:
			continue
		var type := str(m.get("type", ""))
		if not TYPES.has(type) or type == "freeze":
			continue
		var e := amount(m, t)
		var sz := xf.basis.get_scale().y
		match type:
			"knockback":
				var dir := away
				var fr = m.get("from", "other")
				if fr is Array and fr.size() >= 3:
					var d := base - Vector3(float(fr[0]), float(fr[1]), float(fr[2]))
					dir = Vector3(d.x, 0.0, d.z)
				dir = dir.normalized() if dir.length() > 0.001 else Vector3.RIGHT
				var lin := clampf((t - _f(m, "start")) / maxf(_f(m, "end") - _f(m, "start"), 0.001), 0.0, 1.0)
				var arc := 4.0 * lin * (1.0 - lin) * (1.0 if e > 0.0 else 0.0)
				xf.origin += dir * _f(m, "distance") * e + Vector3.UP * _f(m, "height") * arc
				var tb := deg_to_rad(_f(m, "tumble")) * e
				if tb != 0.0:
					xf = _about(xf, xf.origin + Vector3.UP * 0.9 * sz, Basis(Vector3.UP.cross(dir).normalized(), tb))
			"lift":
				var bob := sin(TAU * _f(m, "bob_speed") * maxf(t - _f(m, "start"), 0.0)) * _f(m, "bob")
				xf.origin += Vector3.UP * (_f(m, "height") * e + bob * e)
				var tl := deg_to_rad(_f(m, "tilt")) * e
				if tl != 0.0:
					var side := fwd.cross(Vector3.UP).normalized()
					xf = _about(xf, xf.origin + Vector3.UP * 0.9 * sz, Basis(side, tl))
			"spin":
				var axis := Vector3.UP
				match str(m.get("axis", "up")):
					"forward":
						axis = fwd
					"side":
						axis = fwd.cross(Vector3.UP).normalized()
				if axis.length() < 0.001:
					axis = Vector3.UP
				xf = _about(xf, xf.origin + Vector3.UP * _f(m, "pivot") * sz, Basis(axis.normalized(), deg_to_rad(_f(m, "deg")) * e))
			"slam":
				var t0 := _f(m, "start")
				var t1 := maxf(_f(m, "end"), t0 + 0.001)
				var x := clampf((t - t0) / (t1 - t0), 0.0, 1.0)
				var top := clampf(_f(m, "top"), 0.05, 0.95)
				var y := 0.0
				if x < top:
					y = _ease(x / top, 2.5)
				else:
					y = 1.0 - pow((x - top) / (1.0 - top), 2.2)
				var bk := _f(m, "back")
				var gone := 1.0 if not (bk > 0.0 and t > t1) else 1.0 - clampf((t - t1) / bk, 0.0, 1.0)
				xf.origin += Vector3.UP * _f(m, "height") * y
				var tb := deg_to_rad(_f(m, "tumble")) * clampf((x - top) / (1.0 - top), 0.0, 1.0) * gone
				if tb != 0.0:
					xf = _about(xf, xf.origin + Vector3.UP * 0.9 * sz, Basis(fwd.cross(Vector3.UP).normalized(), tb))
			"scale":
				var to = m.get("to", 0.3)
				var s3 := Vector3.ONE * float(to) if (to is float or to is int) else Vector3.ONE
				if to is Array and to.size() >= 3:
					s3 = Vector3(float(to[0]), float(to[1]), float(to[2]))
				var s := Vector3.ONE.lerp(s3.max(Vector3.ONE * 0.001), e)
				xf.basis = xf.basis * Basis.from_scale(s)
			"squash":
				var sq := squash_at(m, t)
				if sq != 0.0:
					# about the feet, volume kept: y by 1 - sq, the floor plane by 1 / sqrt(1 - sq)
					var sy := maxf(1.0 - sq, 0.05)
					var sxz := 1.0 / sqrt(sy)
					xf.basis = xf.basis * Basis.from_scale(Vector3(sxz, sy, sxz))
			"sink":
				xf.origin += Vector3.DOWN * _f(m, "depth") * e
				var wb := deg_to_rad(_f(m, "wobble")) * sin(TAU * 0.9 * maxf(t - _f(m, "start"), 0.0)) * e
				if wb != 0.0:
					xf = _about(xf, xf.origin, Basis(fwd, wb))
			"drag":
				var spec = m.get("curve", {})
				if spec is Dictionary and not spec.is_empty():
					var ctx := Curves.Ctx.new()
					ctx.life = maxf(_f(m, "end") - _f(m, "start"), 0.001)
					ctx.t = clampf(t - _f(m, "start"), 0.0, ctx.life)
					var co := Curves.evaluate(spec, ctx, 48)
					if co.pts.size() > 1:
						var shift := xf.origin - co.pts[0] if bool(m.get("relative", true)) else Vector3.ZERO
						var p := _along(co.pts, e) + shift
						if e > 0.0:
							if bool(m.get("face", true)):
								var d := _along(co.pts, minf(e + 0.02, 1.0)) - _along(co.pts, maxf(e - 0.02, 0.0))
								d.y = 0.0
								if d.length() > 0.001:
									var sc := xf.basis.get_scale()
									# the character looks along its +X (facing 0 looks along +X)
									var yaw := atan2(-d.z, d.x)
									xf.basis = Basis(Vector3.UP, yaw) * Basis.from_scale(sc)
							xf.origin = p
			"shake":
				var amt := _f(m, "amount") * e
				if amt > 0.0 and t <= maxf(_f(m, "end"), _f(m, "start")) + _f(m, "back"):
					var q := t * _f(m, "freq")
					xf.origin += Vector3(Curves.noise3(Vector3(q, 1.3, 0.0)), Curves.noise3(Vector3(q, 7.7, 3.0)) * 0.4,
						Curves.noise3(Vector3(q, 4.1, 9.0))) * amt
	return xf


## How flat a squash motion has the character at effect time `t`: `amount` at `start`, then a damped spring through 0
## (a stretch on the way back) to rest at `end`; 0 outside.
static func squash_at(m: Dictionary, t: float) -> float:
	var t0 := _f(m, "start")
	var t1 := maxf(_f(m, "end"), t0 + 0.001)
	if t < t0 or t > t1:
		return 0.0
	var x := (t - t0) / (t1 - t0)
	var w := maxf(_f(m, "wobbles"), 0.5)
	return _f(m, "amount") * cos(x * PI * w) * pow(1.0 - x, 2.0)


## The point a share `e` of the way along a polyline, by length.
static func _along(pts: PackedVector3Array, e: float) -> Vector3:
	var total := Curves.polyline_length(pts)
	var want := clampf(e, 0.0, 1.0) * total
	for i in pts.size() - 1:
		var l := pts[i].distance_to(pts[i + 1])
		if want <= l or i == pts.size() - 2:
			return pts[i].lerp(pts[i + 1], clampf(want / maxf(l, 0.000001), 0.0, 1.0))
		want -= l
	return pts[pts.size() - 1]


## Problems with a motions list, in words (empty when it is fine).
static func problems(list) -> Array:
	var out := []
	if not list is Array:
		return ["motions must be a list"]
	for i in list.size():
		var m = list[i]
		if not m is Dictionary:
			out.append("motion %d is not an object" % i)
			continue
		var type := str(m.get("type", ""))
		if not TYPES.has(type):
			out.append("motion %d: unknown type '%s' (one of %s)" % [i, type, ", ".join(TYPES.keys())])
			continue
		for k in m:
			if k != "type" and not COMMON.has(k) and not (TYPES[type] as Dictionary).has(k):
				out.append("motion %d (%s): unknown field '%s'" % [i, type, k])
	return out


## For the schema dump: {common: {field: {default, doc}}, types: {type: {doc, fields}}}.
static func schema() -> Dictionary:
	var common := {}
	for k in COMMON:
		common[k] = {"default": COMMON[k][0], "doc": COMMON[k][1]}
	var ts := {}
	for t in TYPES:
		var f := {}
		for k in TYPES[t]:
			if k == "doc" or k == "ease_default":
				continue
			f[k] = {"default": TYPES[t][k][0], "doc": TYPES[t][k][1]}
		ts[t] = {"doc": TYPES[t]["doc"], "fields": f, "ease": TYPES[t].get("ease_default", 1.0)}
	return {"common": common, "types": ts}
