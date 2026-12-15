extends RefCounted
## Animated curves (docs/any-shape-any-motion.md, section 1): one building block that the sweep, instances, trail, beam
## and spark_field layers (and the tendril layer's spine) take their shape from.
##
## A curve is plain data, a Dictionary:
##   {"source": "helix", "from": "target:hips", "to": "target:chest", "radius": 0.4, "turns": 2,
##    "mods": [{"type": "grow", "in": 0.3}, {"type": "wiggle", "amount": 0.1}],
##    "keys": {"radius": [[0, 0.8], [0.5, 0.35]]}}
## `source` makes the shape, `mods` change it in order, `keys` animate any number of the source over the layer's life
## (k = 0 at the layer's start, 1 at its end, as the material stack's keys; a mod carries its own `keys`). A curve has a
## parameter u from 0 (its root) to 1 (its tip). Grow and retract do not move points: they set the visible range of u.
##
## Points ("from", "to", "center", the entries of "points") are a point in the layer's frame ([x, y, z], metres), an
## anchor name ("target:chest", "hand_r", read every frame, so the curve follows the character) or
## {"anchor": "target:chest", "offset": [x, y, z]}.
##
## Copies: `count` curves from one spec. `place` puts them on a `ring` (round `place_center`, `place_radius`), a `line`
## (`place_from` -> `place_to`) or leaves them in the `same` spot; there the helix, orbit and spiral spread their phase
## evenly. `vary` (share) changes each copy's size by up to that much, seeded.

const MatStack := preload("res://fx/fx_material.gd")

## source -> field -> [default, what it does]. Read by dump_schema.gd for the schema and the capability catalogue.
const SOURCES := {
	"line": {"from": [[0, 0, 0], "start point"], "to": [[0, 2, 0], "end point"]},
	"points": {"points": [[[0, 0, 0], [0, 1, 0], [0.5, 2, 0]], "control points, a smooth curve through them"],
		"frames": [[], "keyed control points: [[k, [p0, p1, ...]], ...], the same number of points in each; overrides points"],
		"closed": [false, "a loop"], "smooth": [true, "false: straight segments between the points"]},
	"path": {"from": [[0, 1, 0], "start"], "to": [[3, 1, 0], "end"], "arc": [0.0, "metres up at the middle (an arch)"],
		"sag": [0.0, "metres down at the middle (a hanging chain)"], "side": [0.0, "metres sideways at the middle"],
		"bulge": [[0, 0, 0], "extra offset of the middle"], "s_curve": [0.0, "metres of an S bend sideways"]},
	"helix": {"from": ["target:ground", "start of the axis"], "to": ["target:head", "end of the axis"],
		"radius": [0.5, "metres"], "radius_to": [-1.0, "radius at the end (-1 = radius): a cone"],
		"turns": [2.0, "turns from start to end"], "phase": [0.0, "degrees"], "spin": [0.0, "turns per second about the axis"]},
	"orbit": {"center": [[0, 1, 0], "centre"], "radius": [1.2, "metres"], "tilt": [[0, 0, 0], "degrees X, Y, Z"],
		"arc": [360.0, "degrees of the circle drawn"], "phase": [0.0, "degrees"], "spin": [0.0, "degrees per second"],
		"rise": [0.0, "metres the end is higher than the start (a slope)"]},
	"spiral": {"center": [[0, 0, 0], "centre of the base"], "radius_from": [0.2, "radius at the start"],
		"radius_to": [1.5, "radius at the end"], "height_from": [0.0, "height at the start"], "height_to": [0.0, "height at the end"],
		"turns": [2.0, "turns"], "phase": [0.0, "degrees"], "spin": [0.0, "turns per second"]},
	"wander": {"from": [[0, 1, 0], "start"], "dir": [[1, 0, 0], "general direction"], "length": [2.0, "metres"],
		"amount": [0.5, "metres of wandering"], "scale": [0.8, "wanderings per metre"], "speed": [0.6, "how fast the wandering changes"]},
	"chain": {"from": ["hand_r", "pinned root (follows its anchor)"], "to": ["none", "pinned end, or none for a free end"],
		"length": [2.0, "metres"], "links": [16, "simulated links"], "gravity": [9.0, "m/s2 down"],
		"drag": [1.5, "air drag"], "stiffness": [0.0, "0 a rope, 1 stiff: keeps its rest shape"],
		"dir": [[1, 0, 0], "rest direction from the root"],
		"kicks": [[], "[[seconds, [x, y, z]], ...] velocity added to the free end (a whip crack)"]},
	"strand": {"root": [[1.6, 0, 0], "where it leaves the ground"], "inward": [[-1, 0, 0], "direction it leans to"],
		"length": [2.6, "metres"], "lean": [12.0, "degrees towards inward at the root"], "curl": [70.0, "degrees of extra bend at the tip"],
		"wiggle": [0.5, "radians of wave at the tip"], "wiggle_freq": [1.2, "waves over the length"],
		"wiggle_speed": [0.9, "waves per second"], "wiggle_root": [0.15, "share of the wave at the root"]},
	"join": {"parts": [[], "curves joined end to start: each part is moved to start where the one before ends"]},
}
## mod -> field -> [default, what it does]
const MODS := {
	"grow": {"in": [0.3, "share of the life to grow"], "start": [0.0, "share of the life when it starts"],
		"ease": [2.0, "> 1 eases out"], "from": ["root", "root: the tip runs out from the root; tip: the other way; middle: both ways"],
		"stagger": [0.0, "seconds of seeded delay per copy"], "style": ["extend", "extend: drawn out along the curve; push: the whole shape slides out of the root"]},
	"retract": {"out": [0.2, "share of the life at the end"], "to": ["root", "root: the tip goes back to the root; tip: the root follows the tip"],
		"ease": [0.5, "< 1 eases in"]},
	"wiggle": {"amount": [0.15, "metres at the tip"], "freq": [1.5, "waves over the length"], "speed": [1.0, "waves per second, running to the tip"],
		"root": [0.1, "share of the amount at the root"], "axis": ["both", "side, normal or both"]},
	"noise": {"amount": [0.2, "metres"], "scale": [1.0, "bumps per metre"], "speed": [0.5, "how fast it changes"],
		"root": [0.0, "share of the amount at the root"]},
	"seek": {"to": ["target:chest", "the point the tip reaches for"], "amount": [1.0, "1 = the tip arrives"],
		"start": [0.2, "share of the life it starts"], "in": [0.25, "share of the life to arrive"], "power": [2.0, "how much of the curve bends (higher = the tip only)"]},
	"wrap": {"from": ["target:hips", "start of the axis to coil round"], "to": ["target:chest", "end of that axis"],
		"radius": [0.3, "metres"], "turns": [1.75, "turns"], "share": [0.45, "share of the curve that coils (the tip end)"],
		"low": [-0.1, "where the coil starts along the axis (share)"], "high": [1.1, "where it ends"],
		"start": [0.35, "share of the life it starts"], "in": [0.15, "share of the life to close"], "squeeze": [0.06, "pulsing tightness"]},
	"pin": {"start": ["none", "point the root is pinned to"], "end": ["none", "point the tip is pinned to"],
		"falloff": [0.5, "share of the length the pin bends"]},
	"move": {"offset": [[0, 0, 0], "metres"], "rotate": [[0, 0, 0], "degrees X, Y, Z"], "spin": [[0, 0, 0], "degrees per second"],
		"scale": [1.0, "size"], "about": [[0, 0, 0], "pivot point"]},
	"jitter": {"amount": [0.1, "metres"], "rate": [20.0, "new jags per second"], "root": [0.0, "share of the amount at the ends"]},
	"lash": {"times": [[0.2], "seconds of each crack"], "amount": [0.6, "metres"], "speed": [2.5, "lengths per second the wave runs"],
		"width": [0.25, "share of the length the wave covers"], "axis": ["side", "side or normal"], "decay": [1.5, "how fast each crack calms"]},
	"travel": {"body": [0.4, "share of the curve the body covers"], "lag": [0.0, "unused"], "start": [0.0, "share of the life the head starts"],
		"in": [1.0, "share of the life to run the curve"], "ease": [1.0, "> 1 eases out"]},
}
## copy fields of a spec
const COPY := {"count": [1, "copies of the curve"], "place": ["same", "same, ring or line"], "place_center": [[0, 0, 0], "ring centre"],
	"place_radius": [1.2, "ring radius"], "place_from": [[-1, 0, 0], "line start"], "place_to": [[1, 0, 0], "line end"],
	"place_jitter": [0.2, "share of the spacing, seeded"], "vary": [0.0, "share by which each copy's size differs, seeded"],
	"seed": [0, "added to the layer's seed"]}

## anchor heights when nothing is staged (tests, a graph without a stage): the target stands 3 m along +X
const _FALLBACK := {"root": 0.0, "ground": 0.0, "hips": 0.95, "chest": 1.3, "head": 1.7, "hand_l": 1.1, "hand_r": 1.1,
	"weapon_grip": 1.1, "weapon_tip": 1.6, "foot_l": 0.05, "foot_r": 0.05}

static var _noise: FastNoiseLite = null


## How a curve reads the world: the instance (anchors), the layer's node (its frame) and the layer's clock.
class Ctx:
	var inst = null
	var node: Node3D = null
	var life := 1.0
	var start := 0.0
	var seed := 0
	var t := 0.0
	var _cache := {}
	var _cache_t := -1.0e9

	func k() -> float:
		return clampf(t / maxf(life, 0.001), 0.0, 1.0)

	## effect time of this frame
	func et() -> float:
		return start + t

	## An anchor in the layer's frame (before the effect's scale) at effect time `at` (default: this frame).
	func anchor(name: String, at := -1.0e9) -> Vector3:
		var when := et() if at <= -1.0e8 else at
		if when != _cache_t:
			_cache.clear()
			_cache_t = when
		if _cache.has(name):
			return _cache[name]
		var p := Vector3.ZERO
		if inst != null and inst.has_anchors():
			var w: Vector3 = inst.anchor_point(name, when)
			inst.restore_pose()
			p = node.transform.affine_inverse() * w / maxf(inst.scale_mul, 0.0001) if node != null else w
		else:
			var tgt := name.begins_with("target:")
			var base := name.trim_prefix("target:")
			p = Vector3(3.0 if tgt else 0.0, float(_FALLBACK.get(base, 1.0)), 0.0)
			if node != null:
				p = node.transform.affine_inverse() * p
		_cache[name] = p
		return p

	## A point: [x, y, z], Vector3, an anchor name or {"anchor": name, "offset": [x, y, z]}
	func point(ref, fallback := Vector3.ZERO) -> Vector3:
		if ref is Vector3:
			return ref
		if ref is Array and ref.size() >= 3:
			return Vector3(float(ref[0]), float(ref[1]), float(ref[2]))
		if ref is String or ref is StringName:
			return fallback if str(ref) in ["", "none"] else anchor(str(ref))
		if ref is Dictionary:
			var base := point(ref.get("anchor", "none"), Vector3.ZERO)
			return base + point(ref.get("offset", [0, 0, 0]))
		return fallback


## The result of evaluating a curve: `pts` (n + 1 points, evenly spaced along the visible part), `u` (each point's
## parameter on the whole curve, for width and colour along it), `hint` (a direction the sweep's profile starts from),
## `visible` false when nothing of it shows.
class Out:
	var pts := PackedVector3Array()
	var u := PackedFloat32Array()
	var hint := Vector3.ZERO
	var visible := true
	var length := 0.0
	## true when a `travel` mod moves a body along the curve: widths and colours run along the visible body
	var body := false


static func noise3(p: Vector3) -> float:
	if _noise == null:
		_noise = FastNoiseLite.new()
		_noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
		_noise.seed = 1337
		_noise.frequency = 1.0
		_noise.fractal_type = FastNoiseLite.FRACTAL_NONE
	return _noise.get_noise_3d(p.x, p.y, p.z)


## A field of a source or mod at life share `k`: its keyed value, its value, or the default.
static func val(d: Dictionary, name: String, def, k: float):
	var v = d.get(name, def)
	var keys = d.get("keys", {})
	if keys is Dictionary and keys.has(name):
		v = MatStack.sample(keys[name], k, v)
	if def is float or def is int:
		return float(v) if typeof(v) in [TYPE_FLOAT, TYPE_INT] else float(def)
	return v


static func _f(d: Dictionary, src: Dictionary, name: String, k: float) -> float:
	return float(val(d, name, src[name][0] if src.has(name) else 0.0, k))


static func _v(d: Dictionary, src: Dictionary, name: String, k: float) -> Vector3:
	var v = val(d, name, src[name][0] if src.has(name) else [0, 0, 0], k)
	if v is Array and v.size() >= 3:
		return Vector3(float(v[0]), float(v[1]), float(v[2]))
	return v if v is Vector3 else Vector3.ZERO


## How many copies a spec makes.
static func copies(spec: Dictionary) -> int:
	return maxi(int(spec.get("count", 1)), 1)


## Evaluates copy `ci` of `spec` at the context's time: n + 1 points evenly along its visible part.
static func evaluate(spec: Dictionary, ctx: Ctx, n: int, ci := 0) -> Out:
	var out := Out.new()
	var k := ctx.k()
	var cn := copies(spec)
	var rng := RandomNumberGenerator.new()
	rng.seed = hash([ctx.seed, int(spec.get("seed", 0)), ci])
	var cinfo := {"ci": ci, "cn": cn, "rng": rng, "ph1": rng.randf() * TAU, "ph2": rng.randf() * TAU,
		"size": 1.0 + (rng.randf() * 2.0 - 1.0) * float(spec.get("vary", 0.0)), "spin": 1.0 if rng.randf() < 0.5 else -1.0,
		"delay": rng.randf()}
	var dense := maxi(n * 2, 64)
	var src := str(spec.get("source", "line"))
	var pts := _source(src, spec, ctx, k, dense, cinfo)
	var hint := Vector3.ZERO
	if pts.size() < 2:
		out.visible = false
		return out
	pts = _place(spec, ctx, pts, cinfo)
	if src == "strand":
		hint = (cinfo.get("inward", Vector3.FORWARD) as Vector3)
	var u0 := 0.0
	var u1 := 1.0
	for m in spec.get("mods", []):
		if not (m is Dictionary):
			continue
		if str(m.get("type", "")) == "travel":
			out.body = true
		var r = _mod(str(m.get("type", "")), m, ctx, k, pts, cinfo, Vector2(u0, u1))
		if r is Vector2:
			u0 = r.x
			u1 = r.y
		elif r is PackedVector3Array:
			pts = r
		elif r is Array:
			pts = r[0]
			u0 = (r[1] as Vector2).x
			u1 = (r[1] as Vector2).y
	if u1 - u0 <= 0.0005:
		out.visible = false
		u1 = u0 + 0.0005
	out.hint = hint
	out.pts = resample(pts, n, u0, u1, out.u)
	out.length = polyline_length(out.pts)
	return out


static func polyline_length(pts: PackedVector3Array) -> float:
	var l := 0.0
	for i in pts.size() - 1:
		l += pts[i].distance_to(pts[i + 1])
	return l


## n + 1 points evenly spaced by arc length over the parameter range [u0, u1] of `pts` (whose points are evenly spaced
## in u); `u_out` receives each output point's u.
static func resample(pts: PackedVector3Array, n: int, u0: float, u1: float, u_out: PackedFloat32Array) -> PackedVector3Array:
	var m := pts.size() - 1
	# cumulative length at each input point
	var cum := PackedFloat32Array()
	cum.resize(m + 1)
	cum[0] = 0.0
	for i in m:
		cum[i + 1] = cum[i] + pts[i].distance_to(pts[i + 1])
	var l0 := _len_at(cum, u0 * m)
	var l1 := _len_at(cum, u1 * m)
	var out := PackedVector3Array()
	out.resize(n + 1)
	u_out.resize(n + 1)
	var j := 0
	for i in n + 1:
		var want := lerpf(l0, l1, float(i) / float(maxi(n, 1)))
		while j < m - 1 and cum[j + 1] < want:
			j += 1
		var seg := maxf(cum[j + 1] - cum[j], 0.000001)
		var x := clampf((want - cum[j]) / seg, 0.0, 1.0)
		if cum[m] <= 0.000001:
			x = 0.0
			var f := lerpf(u0, u1, float(i) / float(maxi(n, 1))) * m
			j = mini(int(f), m - 1)
			x = f - float(j)
		out[i] = pts[j].lerp(pts[j + 1], x)
		u_out[i] = (float(j) + x) / float(m)
	return out


static func _len_at(cum: PackedFloat32Array, f: float) -> float:
	var m := cum.size() - 1
	var i := clampi(int(floor(f)), 0, m - 1)
	return lerpf(cum[i], cum[i + 1], clampf(f - float(i), 0.0, 1.0))


# --- sources -------------------------------------------------------------------------------------------------------


static func _source(src: String, d: Dictionary, ctx: Ctx, k: float, n: int, c: Dictionary) -> PackedVector3Array:
	var S: Dictionary = SOURCES.get(src, SOURCES["line"])
	var pts := PackedVector3Array()
	pts.resize(n + 1)
	var sz: float = c["size"]
	match src:
		"line":
			var a := ctx.point(val(d, "from", S["from"][0], k))
			var b := ctx.point(val(d, "to", S["to"][0], k))
			b = a + (b - a) * sz
			for i in n + 1:
				pts[i] = a.lerp(b, float(i) / float(n))
		"points":
			pts = _points(d, ctx, k, n)
		"path":
			var a := ctx.point(val(d, "from", S["from"][0], k))
			var b := ctx.point(val(d, "to", S["to"][0], k))
			var dir := b - a
			var flat := Vector3(dir.x, 0.0, dir.z)
			var side := Vector3.UP.cross(flat).normalized() if flat.length() > 0.001 else Vector3.RIGHT
			var mid := (a + b) * 0.5 + Vector3.UP * (_f(d, S, "arc", k) - _f(d, S, "sag", k)) * 2.0 \
				+ side * _f(d, S, "side", k) * 2.0 + _v(d, S, "bulge", k) * 2.0
			var sc := _f(d, S, "s_curve", k)
			for i in n + 1:
				var x := float(i) / float(n)
				var p := a * (1.0 - x) * (1.0 - x) + mid * 2.0 * x * (1.0 - x) + b * x * x
				pts[i] = p + side * sc * sin(TAU * x) * 0.5
		"helix":
			var a := ctx.point(val(d, "from", S["from"][0], k))
			var b := ctx.point(val(d, "to", S["to"][0], k))
			var axis := b - a
			if axis.length() < 0.01:
				axis = Vector3.UP
			var ax := axis.normalized()
			var e1 := (Vector3.RIGHT if absf(ax.x) < 0.9 else Vector3.FORWARD).cross(ax).normalized()
			var e2 := ax.cross(e1)
			var r0 := _f(d, S, "radius", k) * sz
			var r1 := _f(d, S, "radius_to", k)
			r1 = r0 if r1 < 0.0 else r1 * sz
			var ph := deg_to_rad(_f(d, S, "phase", k)) + TAU * _f(d, S, "spin", k) * ctx.t
			if str(d.get("place", "same")) == "same":
				ph += TAU * float(c["ci"]) / float(c["cn"])
			var turns := _f(d, S, "turns", k)
			for i in n + 1:
				var x := float(i) / float(n)
				var th := ph + TAU * turns * x
				pts[i] = a + axis * x + (e1 * cos(th) + e2 * sin(th)) * lerpf(r0, r1, x)
		"orbit":
			var ctr := ctx.point(val(d, "center", S["center"][0], k))
			var b := Basis.from_euler(_v(d, S, "tilt", k) * PI / 180.0)
			var r := _f(d, S, "radius", k) * sz
			var arc := deg_to_rad(_f(d, S, "arc", k))
			var ph := deg_to_rad(_f(d, S, "phase", k) + _f(d, S, "spin", k) * ctx.t)
			if str(d.get("place", "same")) == "same":
				ph += TAU * float(c["ci"]) / float(c["cn"])
			var rise := _f(d, S, "rise", k)
			for i in n + 1:
				var x := float(i) / float(n)
				var th := ph + arc * x
				pts[i] = ctr + b * Vector3(cos(th) * r, rise * x, -sin(th) * r)
		"spiral":
			var ctr := ctx.point(val(d, "center", S["center"][0], k))
			var ra := _f(d, S, "radius_from", k) * sz
			var rb := _f(d, S, "radius_to", k) * sz
			var ha := _f(d, S, "height_from", k)
			var hb := _f(d, S, "height_to", k)
			var ph := deg_to_rad(_f(d, S, "phase", k)) + TAU * _f(d, S, "spin", k) * ctx.t
			if str(d.get("place", "same")) == "same":
				ph += TAU * float(c["ci"]) / float(c["cn"])
			var turns := _f(d, S, "turns", k)
			for i in n + 1:
				var x := float(i) / float(n)
				var th := ph + TAU * turns * x
				pts[i] = ctr + Vector3(cos(th) * lerpf(ra, rb, x), lerpf(ha, hb, x), -sin(th) * lerpf(ra, rb, x))
		"wander":
			var a := ctx.point(val(d, "from", S["from"][0], k))
			var dir := _v(d, S, "dir", k)
			dir = dir.normalized() if dir.length() > 0.001 else Vector3.RIGHT
			var L := _f(d, S, "length", k) * sz
			var amt := _f(d, S, "amount", k)
			var scl := _f(d, S, "scale", k)
			var spd := _f(d, S, "speed", k)
			var o: float = c["ph1"] * 10.0
			for i in n + 1:
				var x := float(i) / float(n)
				var q := Vector3(x * L * scl + o, ctx.t * spd, o)
				var w := Vector3(noise3(q), noise3(q + Vector3(31.7, 0, 0)), noise3(q + Vector3(0, 0, 57.1)))
				pts[i] = a + dir * L * x + w * amt * x
		"chain":
			pts = _chain(d, ctx, n, c)
		"strand":
			pts = _strand(d, ctx, k, n, c)
		"join":
			var cur := PackedVector3Array()
			for part in d.get("parts", []):
				if not (part is Dictionary):
					continue
				var p := _source(str(part.get("source", "line")), part, ctx, k, n, c)
				if part.get("mods", []) is Array:
					for m in part.get("mods", []):
						if m is Dictionary and str(m.get("type", "")) in ["wiggle", "noise", "move", "jitter", "seek", "pin", "lash"]:
							var r = _mod(str(m["type"]), m, ctx, k, p, c, Vector2(0, 1))
							if r is PackedVector3Array:
								p = r
				if not cur.is_empty() and bool(part.get("attach", true)):
					var shift: Vector3 = cur[cur.size() - 1] - p[0]
					for i in p.size():
						p[i] += shift
				cur.append_array(p if cur.is_empty() else p.slice(1))
			if cur.size() < 2:
				return PackedVector3Array()
			var dummy := PackedFloat32Array()
			pts = resample(cur, n, 0.0, 1.0, dummy)
	return pts


static func _points(d: Dictionary, ctx: Ctx, k: float, n: int) -> PackedVector3Array:
	var ctrl := []
	var frames = d.get("frames", [])
	if frames is Array and frames.size() > 0:
		# keyed control polygons: find the two frames around k and blend every point
		var a = frames[0]
		var b = frames[0]
		var x := 0.0
		if k <= float(frames[0][0]):
			a = frames[0]
			b = a
		else:
			b = frames[frames.size() - 1]
			a = b
			for i in range(1, frames.size()):
				if k <= float(frames[i][0]):
					a = frames[i - 1]
					b = frames[i]
					x = clampf((k - float(a[0])) / maxf(float(b[0]) - float(a[0]), 0.000001), 0.0, 1.0)
					if b.size() >= 3:
						var p := float(b[2])
						x = 1.0 - pow(1.0 - x, p) if p >= 1.0 else pow(x, 1.0 / maxf(p, 0.01))
					break
		var pa: Array = a[1]
		var pb: Array = b[1]
		for i in mini(pa.size(), pb.size()):
			ctrl.append(ctx.point(pa[i]).lerp(ctx.point(pb[i]), x))
	else:
		for p in d.get("points", SOURCES["points"]["points"][0]):
			ctrl.append(ctx.point(p))
	var out := PackedVector3Array()
	out.resize(n + 1)
	if ctrl.size() == 0:
		return PackedVector3Array()
	if ctrl.size() == 1:
		ctrl.append(ctrl[0] + Vector3.UP * 0.01)
	var closed := bool(d.get("closed", false))
	var smooth := bool(d.get("smooth", true))
	var segs := ctrl.size() if closed else ctrl.size() - 1
	for i in n + 1:
		var f := float(i) / float(n) * float(segs)
		var j := mini(int(f), segs - 1)
		var x := f - float(j)
		var p1: Vector3 = ctrl[j % ctrl.size()]
		var p2: Vector3 = ctrl[(j + 1) % ctrl.size()]
		if not smooth:
			out[i] = p1.lerp(p2, x)
			continue
		var p0: Vector3 = ctrl[(j - 1 + ctrl.size()) % ctrl.size()] if (closed or j > 0) else p1 * 2.0 - p2
		var p3: Vector3 = ctrl[(j + 2) % ctrl.size()] if (closed or j + 2 < ctrl.size()) else p2 * 2.0 - p1
		out[i] = _catmull(p0, p1, p2, p3, x)
	return out


## Centripetal Catmull-Rom between p1 and p2 (no loops or cusps on uneven spacing).
static func _catmull(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, x: float) -> Vector3:
	var t0 := 0.0
	var t1 := t0 + pow(maxf(p0.distance_to(p1), 0.0001), 0.5)
	var t2 := t1 + pow(maxf(p1.distance_to(p2), 0.0001), 0.5)
	var t3 := t2 + pow(maxf(p2.distance_to(p3), 0.0001), 0.5)
	var t := lerpf(t1, t2, x)
	var a1 := p0 * (t1 - t) / (t1 - t0) + p1 * (t - t0) / (t1 - t0)
	var a2 := p1 * (t2 - t) / (t2 - t1) + p2 * (t - t1) / (t2 - t1)
	var a3 := p2 * (t3 - t) / (t3 - t2) + p3 * (t - t2) / (t3 - t2)
	var b1 := a1 * (t2 - t) / (t2 - t0) + a2 * (t - t0) / (t2 - t0)
	var b2 := a2 * (t3 - t) / (t3 - t1) + a3 * (t - t1) / (t3 - t1)
	return b1 * (t2 - t) / (t2 - t1) + b2 * (t - t1) / (t2 - t1)


## The tendril's spine (fx_tendril.gd): `segments` steps from the root, leaning in, curling to the tip, with waves
## running along it in angle, bending towards `seek_p` by `ks`. `p` carries the fields (a tendril layer or a StrandParams).
static func strand_spine(p, root: Vector3, inward: Vector3, length: float, ph1: float, ph2: float, t: float, g: float,
		back: float, segments: int, seek_p = null, ks := 0.0) -> PackedVector3Array:
	var up := Vector3.UP
	var side := inward.cross(up).normalized()
	var ds := length / float(segments)
	var pts := PackedVector3Array()
	pts.resize(segments + 1)
	var d0 := (up * cos(deg_to_rad(p.lean)) + inward * sin(deg_to_rad(p.lean))).normalized()
	var q := root - d0 * length * (1.0 - g * (1.0 - back))
	for j in segments + 1:
		pts[j] = q
		var sj := float(j) / float(segments)
		var amp: float = p.wiggle * lerpf(p.wiggle_root, 1.0, sj)
		var w1: float = amp * sin(TAU * (p.wiggle_freq * sj - p.wiggle_speed * t) + ph1)
		var w2: float = 0.8 * amp * sin(TAU * (p.wiggle_freq * 0.8 * sj - p.wiggle_speed * 0.7 * t) + ph2)
		var th: float = deg_to_rad(p.lean) + deg_to_rad(p.curl) * sj * sj + w1
		var dd := (up * cos(th) * cos(w2) + inward * sin(th) * cos(w2) + side * sin(w2)).normalized()
		if ks > 0.0:
			var to: Vector3 = (seek_p as Vector3) - q
			if to.length() > 0.01:
				dd = dd.lerp(to.normalized(), clampf(ks * pow(sj, 1.5), 0.0, 1.0)).normalized()
		q += dd * ds
	return pts


class StrandParams:
	var lean := 12.0
	var curl := 70.0
	var wiggle := 0.5
	var wiggle_freq := 1.2
	var wiggle_speed := 0.9
	var wiggle_root := 0.15


static func _strand(d: Dictionary, ctx: Ctx, k: float, n: int, c: Dictionary) -> PackedVector3Array:
	var S: Dictionary = SOURCES["strand"]
	var p := StrandParams.new()
	for f in ["lean", "curl", "wiggle", "wiggle_freq", "wiggle_speed", "wiggle_root"]:
		p.set(f, _f(d, S, f, k))
	var root := ctx.point(val(d, "root", S["root"][0], k))
	var inward := _v(d, S, "inward", k)
	inward.y = 0.0
	inward = inward.normalized() if inward.length() > 0.001 else Vector3.FORWARD
	c["inward"] = inward
	return strand_spine(p, root, inward, _f(d, S, "length", k) * float(c["size"]), c["ph1"], c["ph2"], ctx.t, 1.0, 0.0, n)


## A chain of springs (verlet), simulated at 120 steps per second from the layer's start; the state is kept on the layer's
## node and simulated again from the start when time goes back (scrubbing), so a time always gives the same shape.
static func _chain(d: Dictionary, ctx: Ctx, n: int, c: Dictionary) -> PackedVector3Array:
	var S: Dictionary = SOURCES["chain"]
	var links := clampi(int(d.get("links", S["links"][0])), 2, 64)
	var L := float(d.get("length", S["length"][0])) * float(c["size"])
	var seg := L / float(links)
	var rest_dir := _v(d, S, "dir", 0.0)
	rest_dir = rest_dir.normalized() if rest_dir.length() > 0.001 else Vector3.RIGHT
	var grav := float(d.get("gravity", S["gravity"][0]))
	var drag := float(d.get("drag", S["drag"][0]))
	var stiff := clampf(float(d.get("stiffness", S["stiffness"][0])), 0.0, 1.0)
	var to_ref = d.get("to", "none")
	var pinned_end := not (to_ref is String and str(to_ref) in ["", "none"])
	var key := "chain_%d" % int(c["ci"])
	var st: Dictionary = ctx.node.get_meta(key, {}) if ctx.node != null else {}
	var dt := 1.0 / 120.0
	if st.is_empty() or float(st["t"]) > ctx.t + 0.0001:
		var root := _chain_root(d, ctx, 0.0)
		var pos := PackedVector3Array()
		for i in links + 1:
			pos.append(root + rest_dir * seg * float(i))
		st = {"t": 0.0, "pos": pos, "prev": pos.duplicate()}
	var pos: PackedVector3Array = st["pos"]
	var prev: PackedVector3Array = st["prev"]
	var kicks: Array = d.get("kicks", [])
	while float(st["t"]) + dt <= ctx.t + 0.00001:
		var tt: float = float(st["t"]) + dt
		var root := _chain_root(d, ctx, tt)
		var damp := clampf(1.0 - drag * dt, 0.0, 1.0)
		for i in range(1, links + 1):
			var v := (pos[i] - prev[i]) * damp
			prev[i] = pos[i]
			pos[i] += v + Vector3.DOWN * grav * dt * dt
		for kk in kicks:
			if kk is Array and kk.size() >= 2 and float(kk[0]) > tt - dt and float(kk[0]) <= tt:
				var imp := ctx.point(kk[1]) * dt
				for i in range(1, links + 1):
					prev[i] -= imp * pow(float(i) / float(links), 2.0)
		pos[0] = root
		prev[0] = root
		if stiff > 0.0:
			# bending stiffness: each link is pulled towards the straight continuation of the one before (the first towards
			# the rest direction), once per step
			for i in range(1, links + 1):
				var want := pos[i - 1] + (pos[i - 1] - pos[i - 2]).normalized() * seg if i >= 2 else pos[0] + rest_dir * seg
				pos[i] = pos[i].lerp(want, stiff * stiff * 0.2)
		var end_p := ctx.point(to_ref, Vector3.ZERO) if pinned_end else Vector3.ZERO
		for _it in 6:
			for i in links:
				var a := pos[i]
				var b := pos[i + 1]
				var dd := b - a
				var l := dd.length()
				if l < 0.000001:
					continue
				var corr := dd * (1.0 - seg / l)
				if i == 0:
					pos[i + 1] -= corr
				else:
					pos[i] += corr * 0.5
					pos[i + 1] -= corr * 0.5
			if pinned_end:
				pos[links] = end_p
			for i in range(1, links + 1):
				if pos[i].y < 0.0:
					pos[i].y = 0.0
		st["t"] = tt
	if ctx.node != null:
		ctx.node.set_meta(key, st)
	var dummy := PackedFloat32Array()
	return resample(pos, n, 0.0, 1.0, dummy)


static func _chain_root(d: Dictionary, ctx: Ctx, tt: float) -> Vector3:
	var ref = d.get("from", SOURCES["chain"]["from"][0])
	if ref is String and not str(ref) in ["", "none"]:
		return ctx.anchor(str(ref), ctx.start + tt if ctx.inst != null and ctx.inst.has_anchors() else -1.0e9)
	return ctx.point(ref)


## Copies: move copy `ci` to its place (ring or line); the whole shape turns to face the ring's centre.
static func _place(d: Dictionary, ctx: Ctx, pts: PackedVector3Array, c: Dictionary) -> PackedVector3Array:
	var place := str(d.get("place", "same"))
	if place == "same":
		return pts
	var cn: int = c["cn"]
	var ci: int = c["ci"]
	var rng: RandomNumberGenerator = c["rng"]
	var jit := float(d.get("place_jitter", COPY["place_jitter"][0]))
	var origin := pts[0]
	var at := Vector3.ZERO
	var yaw := 0.0
	if place == "ring":
		var ctr := ctx.point(d.get("place_center", COPY["place_center"][0]))
		var a := TAU * (float(ci) + (rng.randf() - 0.5) * jit) / float(cn)
		var r := float(d.get("place_radius", COPY["place_radius"][0])) * (1.0 + (rng.randf() * 2.0 - 1.0) * jit * 0.5)
		at = ctr + Vector3(cos(a) * r, 0.0, sin(a) * r)
		yaw = -a
		c["inward"] = Vector3(-cos(a), 0.0, -sin(a))
	else:
		var a := ctx.point(d.get("place_from", COPY["place_from"][0]))
		var b := ctx.point(d.get("place_to", COPY["place_to"][0]))
		var x := (float(ci) + 0.5 + (rng.randf() - 0.5) * jit) / float(cn)
		at = a.lerp(b, clampf(x, 0.0, 1.0))
	var basis := Basis(Vector3.UP, yaw)
	var out := PackedVector3Array()
	out.resize(pts.size())
	for i in pts.size():
		out[i] = at + basis * (pts[i] - origin)
	return out


# --- mods ----------------------------------------------------------------------------------------------------------


## Parallel-transported frames along a polyline: [tangents, normals]; the first normal is `hint` made perpendicular.
static func frames(pts: PackedVector3Array, hint: Vector3) -> Array:
	var n := pts.size()
	var tans := PackedVector3Array()
	var nrms := PackedVector3Array()
	tans.resize(n)
	nrms.resize(n)
	var nrm := hint
	for j in n:
		var tan: Vector3 = pts[mini(j + 1, n - 1)] - pts[maxi(j - 1, 0)]
		tan = tan.normalized() if tan.length() > 0.00001 else Vector3.UP
		if j == 0 and nrm.length() < 0.001:
			nrm = Vector3.UP if absf(tan.dot(Vector3.UP)) < 0.9 else Vector3.RIGHT
		nrm = (nrm - tan * nrm.dot(tan))
		nrm = nrm.normalized() if nrm.length() > 0.00001 else tan.cross(Vector3.RIGHT).normalized()
		tans[j] = tan
		nrms[j] = nrm
	return [tans, nrms]


static func _mod(type: String, m: Dictionary, ctx: Ctx, k: float, pts: PackedVector3Array, c: Dictionary, vis: Vector2):
	var M: Dictionary = MODS.get(type, {})
	var n := pts.size() - 1
	match type:
		"grow":
			var dl: float = float(c["delay"]) * _f(m, M, "stagger", k)
			var x := (ctx.t - dl - _f(m, M, "start", k) * ctx.life) / maxf(_f(m, M, "in", k) * ctx.life, 0.001)
			var g := _ease(clampf(x, 0.0, 1.0), _f(m, M, "ease", k))
			if str(m.get("style", "extend")) == "push":
				# the shape slides out of its root along the root's direction: the visible part is the tip end
				var dir := (pts[mini(1, n)] - pts[0]).normalized()
				var L := polyline_length(pts)
				var out := pts.duplicate()
				for i in out.size():
					out[i] -= dir * L * (1.0 - g)
				# the part still behind the root ("underground") is hidden: the visible part is the tip end
				return [out, Vector2(maxf(vis.x, 1.0 - g), vis.y)]
			match str(m.get("from", "root")):
				"tip":
					return Vector2(maxf(vis.x, 1.0 - g), vis.y)
				"middle":
					return Vector2(maxf(vis.x, 0.5 - 0.5 * g), minf(vis.y, 0.5 + 0.5 * g))
			return Vector2(vis.x, minf(vis.y, g))
		"retract":
			var o := _f(m, M, "out", k)
			if o <= 0.0:
				return vis
			var r := _ease(clampf((k - (1.0 - o)) / o, 0.0, 1.0), _f(m, M, "ease", k))
			if str(m.get("to", "root")) == "tip":
				return Vector2(maxf(vis.x, r), vis.y)
			return Vector2(vis.x, minf(vis.y, 1.0 - r))
		"travel":
			var x := (ctx.t - _f(m, M, "start", k) * ctx.life) / maxf(_f(m, M, "in", k) * ctx.life, 0.001)
			var h := _ease(clampf(x, 0.0, 1.0), _f(m, M, "ease", k))
			var body := _f(m, M, "body", k)
			return Vector2(maxf(vis.x, h - body), minf(vis.y, maxf(h, 0.0005)))
		"wiggle":
			var fr := frames(pts, Vector3.ZERO)
			var amt := _f(m, M, "amount", k)
			var freq := _f(m, M, "freq", k)
			var spd := _f(m, M, "speed", k)
			var root := _f(m, M, "root", k)
			var axis := str(m.get("axis", "both"))
			var out := pts.duplicate()
			for i in n + 1:
				var u := float(i) / float(n)
				var a := amt * lerpf(root, 1.0, u)
				var nr: Vector3 = fr[1][i]
				var bn: Vector3 = (fr[0][i] as Vector3).cross(nr)
				var w1 := a * sin(TAU * (freq * u - spd * ctx.t) + float(c["ph1"]))
				var w2 := 0.8 * a * sin(TAU * (freq * 0.8 * u - spd * 0.7 * ctx.t) + float(c["ph2"]))
				if axis == "side":
					out[i] += bn * w1
				elif axis == "normal":
					out[i] += nr * w1
				else:
					out[i] += bn * w1 + nr * w2
			return out
		"noise":
			var amt := _f(m, M, "amount", k)
			var scl := _f(m, M, "scale", k)
			var spd := _f(m, M, "speed", k)
			var root := _f(m, M, "root", k)
			var o: float = float(c["ph1"]) * 7.0
			var out := pts.duplicate()
			for i in n + 1:
				var u := float(i) / float(n)
				var q: Vector3 = pts[i] * scl + Vector3(o, ctx.t * spd, -o)
				out[i] += Vector3(noise3(q), noise3(q + Vector3(19.3, 0, 0)), noise3(q + Vector3(0, 0, 41.9))) * amt * lerpf(root, 1.0, u)
			return out
		"seek":
			var to := ctx.point(m.get("to", M["to"][0]))
			var s := _f(m, M, "amount", k) * _ease(clampf((k - _f(m, M, "start", k)) / maxf(_f(m, M, "in", k), 0.001), 0.0, 1.0), 2.0)
			if s <= 0.0:
				return pts
			var tip_at := pts[int(round(vis.y * n))]
			var err := to - tip_at
			var pw := _f(m, M, "power", k)
			var out := pts.duplicate()
			for i in n + 1:
				var u := float(i) / float(n) / maxf(vis.y, 0.001)
				out[i] += err * s * pow(clampf(u, 0.0, 1.0), pw) if u <= 1.0 else err * s
			return out
		"wrap":
			return _wrap(m, M, ctx, k, pts, c)
		"pin":
			var fall := clampf(_f(m, M, "falloff", k), 0.01, 1.0)
			var out := pts.duplicate()
			var sref = m.get("start", "none")
			var eref = m.get("end", "none")
			if not (sref is String and str(sref) in ["", "none"]):
				var e0 := ctx.point(sref) - pts[0]
				for i in n + 1:
					var u := float(i) / float(n)
					out[i] += e0 * (1.0 - smoothstep(0.0, fall, u))
			if not (eref is String and str(eref) in ["", "none"]):
				var e1 := ctx.point(eref) - out[n]
				for i in n + 1:
					var u := float(i) / float(n)
					out[i] += e1 * smoothstep(1.0 - fall, 1.0, u)
			return out
		"move":
			var about := ctx.point(m.get("about", [0, 0, 0]))
			var rot := (_v(m, M, "rotate", k) + _v(m, M, "spin", k) * ctx.t) * PI / 180.0
			var b := Basis.from_euler(rot) * _f(m, M, "scale", k)
			var off := _v(m, M, "offset", k)
			var out := pts.duplicate()
			for i in n + 1:
				out[i] = about + b * (pts[i] - about) + off
			return out
		"jitter":
			var amt := _f(m, M, "amount", k)
			var rate := maxf(_f(m, M, "rate", k), 0.001)
			var root := _f(m, M, "root", k)
			var frame := int(floor(ctx.t * rate))
			var r := RandomNumberGenerator.new()
			var out := pts.duplicate()
			var segs := 8
			var offs := []
			r.seed = hash([frame, int(c["ci"]), ctx.seed])
			for i in segs + 1:
				offs.append(Vector3(r.randf() - 0.5, r.randf() - 0.5, r.randf() - 0.5) * 2.0)
			for i in n + 1:
				var u := float(i) / float(n)
				var f := u * segs
				var j := mini(int(f), segs - 1)
				var w := lerpf(root, 1.0, sin(PI * u))
				out[i] += (offs[j] as Vector3).lerp(offs[j + 1], f - float(j)) * amt * w
			return out
		"lash":
			var fr := frames(pts, Vector3.ZERO)
			var amt := _f(m, M, "amount", k)
			var spd := _f(m, M, "speed", k)
			var wid := maxf(_f(m, M, "width", k), 0.02)
			var dec := _f(m, M, "decay", k)
			var normal := str(m.get("axis", "side")) == "normal"
			var out := pts.duplicate()
			var sign := 1.0
			for tc in m.get("times", M["times"][0]):
				var dt: float = ctx.t - float(tc)
				sign = -sign
				if dt < 0.0:
					continue
				var front := dt * spd
				var a := amt * exp(-dec * dt) * sign
				for i in n + 1:
					var u := float(i) / float(n)
					var x := (front - u) / wid
					if x < -1.0 or x > 3.0:
						continue
					var w := sin(PI * clampf(x, -1.0, 1.0)) * exp(-maxf(x, 0.0)) * u
					var dir: Vector3 = fr[1][i] if normal else (fr[0][i] as Vector3).cross(fr[1][i])
					out[i] += dir * a * w
			return out
	return null


static func _ease(x: float, p: float) -> float:
	if p >= 1.0:
		return 1.0 - pow(1.0 - clampf(x, 0.0, 1.0), p)
	return pow(clampf(x, 0.0, 1.0), 1.0 / maxf(p, 0.01))


## The tendril's coil (fx_tendril.gd): the last `share` of the curve becomes a helix round the line from -> to, the rest
## bends to meet it; this copy takes its own slice of the axis and turns its own way.
static func wrap_helix(pts: PackedVector3Array, a: Vector3, b: Vector3, c: float, order: int, nwrap: int, segments: int,
		share_: float, low: float, high: float, turns_: float, radius_: float, ph1: float, ph2: float, spin: float,
		t: float, squeeze_amt := 0.06) -> PackedVector3Array:
	var axis: Vector3 = b - a
	if axis.length() < 0.01:
		axis = Vector3.UP * 0.5
	var ax := axis.normalized()
	var e1 := (Vector3.RIGHT if absf(ax.x) < 0.9 else Vector3.FORWARD).cross(ax).normalized()
	var e2 := ax.cross(e1)
	var share := 1.0 / float(maxi(nwrap, 1))
	var h0 := lerpf(low, high, float(order) * share * 0.6)
	var h1 := lerpf(low, high, minf(float(order) * share * 0.6 + 0.55 + 0.45 * share, 1.0))
	var j0 := int(round(float(segments) * (1.0 - share_)))
	var turns := turns_ * lerpf(0.35, 1.0, c)
	var th0: float = ph1
	var squeeze := 1.0 - squeeze_amt * sin(t * 7.0 + ph2)
	var wrapped := PackedVector3Array()
	wrapped.resize(segments + 1)
	for j in range(j0, segments + 1):
		var u := float(j - j0) / float(maxi(segments - j0, 1))
		var th := th0 + spin * TAU * turns * u
		var r := radius_ * squeeze * lerpf(1.15, 0.85, u)
		wrapped[j] = a + axis * lerpf(h0, h1, u) + (e1 * cos(th) + e2 * sin(th)) * r
	var err: Vector3 = wrapped[j0] - pts[j0]
	for j in j0:
		var x := float(j) / float(maxi(j0, 1))
		wrapped[j] = pts[j] + err * (x * x * (3.0 - 2.0 * x))
	var out := pts.duplicate()
	for j in segments + 1:
		out[j] = pts[j].lerp(wrapped[j], c)
	return out


static func _wrap(m: Dictionary, M: Dictionary, ctx: Ctx, k: float, pts: PackedVector3Array, c: Dictionary) -> PackedVector3Array:
	var cc := _ease(clampf((k - _f(m, M, "start", k)) / maxf(_f(m, M, "in", k), 0.001), 0.0, 1.0), 2.0)
	if cc <= 0.0:
		return pts
	var a := ctx.point(m.get("from", M["from"][0]))
	var b := ctx.point(m.get("to", M["to"][0]), a + Vector3.UP * 0.6)
	return wrap_helix(pts, a, b, cc, int(c["ci"]), int(c["cn"]), pts.size() - 1, _f(m, M, "share", k), _f(m, M, "low", k),
		_f(m, M, "high", k), _f(m, M, "turns", k), _f(m, M, "radius", k), c["ph1"], c["ph2"], c["spin"], ctx.t,
		_f(m, M, "squeeze", k))
